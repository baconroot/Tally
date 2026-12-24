import { Hono } from 'hono';
import { getDefaultExchangeRate } from '@shared/currencies';
import type { Transaction, TransactionSplit } from '@shared/types';
import {
  createTransactionSchema,
  reimburseSchema,
  settleDebtSchema,
  updateTransactionSchema,
} from '@shared/validation';
import type { AppVariables, Env } from '../types';
import { hasRole, requireAuth, requireOrgRole } from '../lib/auth';
import {
  computeAccountDeltas,
  computeClearingData,
  hydrateTransactionRow,
  loadAccountsMap,
  loadOrgRateMap,
} from '../lib/balance';
import { generateId } from '../lib/crypto';
import { broadcastOrgEvent, writeAuditLog } from '../lib/realtime';

const txRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

async function attachSplitsAndRefunds(
  env: Env,
  orgId: string,
  rows: Record<string, unknown>[]
): Promise<Transaction[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => String(r.id));
  const placeholders = ids.map(() => '?').join(',');

  const [splitsRes, refundsRes] = await Promise.all([
    env.DB.prepare(
      `SELECT s.*, COALESCE(NULLIF(m.nickname, ''), u.name) as user_name, u.avatar_color as user_avatar_color
       FROM transaction_splits s
       LEFT JOIN users u ON u.id = s.user_id
       LEFT JOIN org_members m ON m.org_id = s.org_id AND m.user_id = s.user_id
       WHERE s.org_id = ? AND s.transaction_id IN (${placeholders})`
    )
      .bind(orgId, ...ids)
      .all<TransactionSplit>(),
    env.DB.prepare(
      `SELECT parent_tx_id, SUM(base_amount_cents) as total_refund
       FROM transactions
       WHERE org_id = ? AND is_deleted = 0 AND type = 'refund' AND parent_tx_id IN (${placeholders})
       GROUP BY parent_tx_id`
    )
      .bind(orgId, ...ids)
      .all<{ parent_tx_id: string; total_refund: number }>(),
  ]);

  const splitsByTx = new Map<string, TransactionSplit[]>();
  for (const s of splitsRes.results) {
    const arr = splitsByTx.get(s.transaction_id) || [];
    arr.push(s);
    splitsByTx.set(s.transaction_id, arr);
  }

  const refundByTx = new Map<string, number>();
  for (const r of refundsRes.results) {
    refundByTx.set(r.parent_tx_id, Number(r.total_refund || 0));
  }

  return rows.map((row) => {
    const id = String(row.id);
    return hydrateTransactionRow(row, splitsByTx.get(id) || [], refundByTx.get(id) || 0);
  });
}

// List transactions
txRoutes.get('/orgs/:orgId/transactions', requireAuth, requireOrgRole('viewer'), async (c) => {
  const orgId = c.get('orgId')!;
  const q = c.req.query();

  const where: string[] = ['org_id = ?'];
  const params: unknown[] = [orgId];

  if (q.includeDeleted === '1') {
    where.push('is_deleted = 1');
  } else {
    where.push('is_deleted = 0');
  }

  if (q.ledgerId) {
    where.push('ledger_id = ?');
    params.push(q.ledgerId);
  }
  if (q.month && /^\d{4}-\d{2}$/.test(q.month)) {
    where.push("substr(occurred_at, 1, 7) = ?");
    params.push(q.month);
  }
  if (q.from) {
    where.push('occurred_at >= ?');
    params.push(q.from);
  }
  if (q.to) {
    where.push('occurred_at <= ?');
    params.push(q.to.length === 10 ? `${q.to}T23:59:59` : q.to);
  }
  if (q.type) {
    where.push('type = ?');
    params.push(q.type);
  }
  if (q.categoryId) {
    where.push('category_id = ?');
    params.push(q.categoryId);
  }
  if (q.accountId) {
    where.push('(account_id = ? OR to_account_id = ?)');
    params.push(q.accountId, q.accountId);
  }
  if (q.payerUserId) {
    where.push('(payer_user_id = ? OR recorded_by = ?)');
    params.push(q.payerUserId, q.payerUserId);
  }
  if (q.fundingSource) {
    where.push('funding_source = ?');
    params.push(q.fundingSource);
  }
  if (q.reimbursementStatus) {
    where.push('reimbursement_status = ?');
    params.push(q.reimbursementStatus);
  }
  if (q.currency) {
    where.push('currency = ?');
    params.push(q.currency.toUpperCase());
  }
  if (q.q && q.q.trim()) {
    const like = `%${q.q.trim()}%`;
    where.push('(note LIKE ? OR tags_json LIKE ?)');
    params.push(like, like);
  }

  const limit = Math.min(500, Math.max(1, Number(q.limit || 200)));
  const offset = Math.max(0, Number(q.offset || 0));

  const sql = `SELECT * FROM transactions WHERE ${where.join(' AND ')} ORDER BY occurred_at DESC, created_at DESC LIMIT ? OFFSET ?`;
  const rowsRes = await c.env.DB.prepare(sql)
    .bind(...params, limit, offset)
    .all<Record<string, unknown>>();

  const transactions = await attachSplitsAndRefunds(c.env, orgId, rowsRes.results);
  return c.json({ transactions });
});

// Create transaction (atomic D1 batch: tx + splits + account deltas)
txRoutes.post('/orgs/:orgId/transactions', requireAuth, requireOrgRole('member'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createTransactionSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
  }

  const d = parsed.data;
  const org = await c.env.DB.prepare('SELECT base_currency FROM organizations WHERE id = ?')
    .bind(orgId)
    .first<{ base_currency: string }>();
  if (!org) return c.json({ error: '组织不存在' }, 404);

  const [accountsMap, rateMap] = await Promise.all([
    loadAccountsMap(c.env, orgId),
    loadOrgRateMap(c.env, orgId, org.base_currency),
  ]);

  const currency = d.currency.toUpperCase();
  const exchangeRate =
    currency === org.base_currency
      ? 1
      : d.exchange_rate ||
        rateMap.get(currency) ||
        getDefaultExchangeRate(currency, org.base_currency);
  const baseAmountCents = Math.round(d.amount_cents * exchangeRate);

  const txId = generateId('tx');
  const now = new Date().toISOString();
  const fundingSource = d.type === 'expense' || d.type === 'refund' ? d.funding_source : 'org_account';
  const reimbursementStatus =
    d.type === 'expense' && fundingSource === 'member_advance' ? 'pending' : 'none';
  const payerUserId = d.payer_user_id ?? user.id;

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO transactions (
        id, org_id, ledger_id, type, category_id, account_id, to_account_id,
        currency, amount_cents, exchange_rate, base_amount_cents, fee_cents,
        occurred_at, note, tags_json, recorded_by, payer_user_id,
        funding_source, reimbursement_status, reimbursed_by_tx_id, parent_tx_id,
        settlement_to_user_id, attachments_json, version, is_deleted, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, 1, 0, ?, ?)`
    ).bind(
      txId,
      orgId,
      d.ledger_id,
      d.type,
      d.category_id ?? null,
      d.account_id ?? null,
      d.to_account_id ?? null,
      currency,
      d.amount_cents,
      exchangeRate,
      baseAmountCents,
      d.fee_cents || 0,
      d.occurred_at,
      d.note,
      JSON.stringify(d.tags || []),
      user.id,
      payerUserId,
      fundingSource,
      reimbursementStatus,
      d.parent_tx_id ?? null,
      JSON.stringify(d.attachments || []),
      now,
      now
    ),
  ];

  // Insert splits for member_split
  if (d.type === 'expense' && fundingSource === 'member_split' && d.splits && d.splits.length > 0) {
    let allocatedBase = 0;
    d.splits.forEach((sp, idx) => {
      const spBase =
        idx === d.splits.length - 1
          ? Math.max(0, baseAmountCents - allocatedBase)
          : Math.round(sp.amount_cents * exchangeRate);
      allocatedBase += spBase;
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO transaction_splits (id, org_id, transaction_id, user_id, share_mode, share_value, amount_cents, base_amount_cents)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          generateId('spl'),
          orgId,
          txId,
          sp.user_id,
          sp.share_mode,
          sp.share_value,
          sp.amount_cents,
          spBase
        )
      );
    });
  }

  // Apply account balance deltas atomically
  const deltas = computeAccountDeltas(
    {
      type: d.type,
      account_id: d.account_id ?? null,
      to_account_id: d.to_account_id ?? null,
      currency,
      amount_cents: d.amount_cents,
      base_amount_cents: baseAmountCents,
      fee_cents: d.fee_cents || 0,
      funding_source: fundingSource,
    },
    accountsMap,
    org.base_currency,
    rateMap,
    1
  );

  for (const delta of deltas) {
    statements.push(
      c.env.DB.prepare(
        'UPDATE accounts SET balance_cents = balance_cents + ?, updated_at = ? WHERE id = ? AND org_id = ?'
      ).bind(delta.deltaCents, now, delta.accountId, orgId)
    );
  }

  await c.env.DB.batch(statements);

  const typeLabel =
    d.type === 'expense'
      ? '支出'
      : d.type === 'income'
        ? '收入'
        : d.type === 'transfer'
          ? '转账'
          : '退款';
  const summary = `${typeLabel} ${currency} ${(d.amount_cents / 100).toFixed(2)}${d.note ? ` · ${d.note}` : ''}`;

  await writeAuditLog(c.env, {
    orgId,
    actorUserId: user.id,
    action: 'create',
    entityType: 'transaction',
    entityId: txId,
    summary,
  });

  await broadcastOrgEvent(c.env, orgId, {
    type: 'tx:changed',
    actorId: user.id,
    actorName: user.name,
    summary: `${user.name} 记了一笔${summary}`,
    entityId: txId,
  });

  const createdRow = await c.env.DB.prepare('SELECT * FROM transactions WHERE id = ?')
    .bind(txId)
    .first<Record<string, unknown>>();
  const [transaction] = createdRow ? await attachSplitsAndRefunds(c.env, orgId, [createdRow]) : [];

  return c.json({ transaction }, 201);
});

// Update transaction with optimistic lock + atomic balance reversal/re-application
txRoutes.patch(
  '/orgs/:orgId/transactions/:txId',
  requireAuth,
  requireOrgRole('member'),
  async (c) => {
    const orgId = c.get('orgId')!;
    const user = c.get('user');
    const orgRole = c.get('orgRole')!;
    const txId = c.req.param('txId')!;

    const body = await c.req.json().catch(() => null);
    const parsed = updateTransactionSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
    }

    const existingRow = await c.env.DB.prepare(
      'SELECT * FROM transactions WHERE id = ? AND org_id = ? AND is_deleted = 0'
    )
      .bind(txId, orgId)
      .first<Record<string, unknown>>();

    if (!existingRow) return c.json({ error: '账单不存在' }, 404);
    const prev = hydrateTransactionRow(existingRow);

    if (prev.recorded_by !== user.id && !hasRole(orgRole, 'admin')) {
      return c.json({ error: '仅管理员或创建人可编辑该账单' }, 403);
    }

    // Optimistic locking check
    if (prev.version !== parsed.data.version) {
      const [latest] = await attachSplitsAndRefunds(c.env, orgId, [existingRow]);
      return c.json(
        { error: '该记录刚被其他成员更新，请刷新后重试', conflict: true, latest },
        409
      );
    }

    const org = await c.env.DB.prepare('SELECT base_currency FROM organizations WHERE id = ?')
      .bind(orgId)
      .first<{ base_currency: string }>();
    if (!org) return c.json({ error: '组织不存在' }, 404);

    const [accountsMap, rateMap] = await Promise.all([
      loadAccountsMap(c.env, orgId),
      loadOrgRateMap(c.env, orgId, org.base_currency),
    ]);

    const d = parsed.data;
    const nextType = (d.type ?? prev.type) as Transaction['type'];
    const nextLedgerId = d.ledger_id ?? prev.ledger_id;
    const nextCategoryId = d.category_id !== undefined ? d.category_id : prev.category_id;
    const nextAccountId = d.account_id !== undefined ? d.account_id : prev.account_id;
    const nextToAccountId = d.to_account_id !== undefined ? d.to_account_id : prev.to_account_id;
    const nextCurrency = (d.currency ?? prev.currency).toUpperCase();
    const nextAmountCents = d.amount_cents ?? prev.amount_cents;
    const nextRate =
      nextCurrency === org.base_currency
        ? 1
        : d.exchange_rate ??
          (nextCurrency === prev.currency ? prev.exchange_rate : rateMap.get(nextCurrency)) ??
          getDefaultExchangeRate(nextCurrency, org.base_currency);
    const nextBaseCents = Math.round(nextAmountCents * nextRate);
    const nextFeeCents = d.fee_cents ?? prev.fee_cents;
    const nextOccurredAt = d.occurred_at ?? prev.occurred_at;
    const nextNote = d.note !== undefined ? d.note : prev.note;
    const nextTags = d.tags !== undefined ? d.tags : prev.tags;
    const nextPayerId = d.payer_user_id !== undefined ? d.payer_user_id : prev.payer_user_id;
    const nextFunding =
      nextType === 'expense' || nextType === 'refund'
        ? d.funding_source ?? prev.funding_source
        : 'org_account';
    const nextReimburseStatus =
      prev.reimbursement_status === 'reimbursed'
        ? 'reimbursed'
        : nextType === 'expense' && nextFunding === 'member_advance'
          ? 'pending'
          : 'none';
    const nextAttachments = d.attachments !== undefined ? d.attachments : prev.attachments;
    const now = new Date().toISOString();

    const statements: D1PreparedStatement[] = [];

    // 1. Reverse previous account balance deltas
    const reverseDeltas = computeAccountDeltas(prev, accountsMap, org.base_currency, rateMap, -1);
    for (const delta of reverseDeltas) {
      statements.push(
        c.env.DB.prepare(
          'UPDATE accounts SET balance_cents = balance_cents + ?, updated_at = ? WHERE id = ? AND org_id = ?'
        ).bind(delta.deltaCents, now, delta.accountId, orgId)
      );
    }

    // 2. Update transaction row with version guard
    statements.push(
      c.env.DB.prepare(
        `UPDATE transactions
         SET ledger_id = ?, type = ?, category_id = ?, account_id = ?, to_account_id = ?,
             currency = ?, amount_cents = ?, exchange_rate = ?, base_amount_cents = ?, fee_cents = ?,
             occurred_at = ?, note = ?, tags_json = ?, payer_user_id = ?, funding_source = ?,
             reimbursement_status = ?, attachments_json = ?, version = version + 1, updated_at = ?
         WHERE id = ? AND org_id = ? AND version = ?`
      ).bind(
        nextLedgerId,
        nextType,
        nextCategoryId,
        nextAccountId,
        nextToAccountId,
        nextCurrency,
        nextAmountCents,
        nextRate,
        nextBaseCents,
        nextFeeCents,
        nextOccurredAt,
        nextNote,
        JSON.stringify(nextTags),
        nextPayerId,
        nextFunding,
        nextReimburseStatus,
        JSON.stringify(nextAttachments),
        now,
        txId,
        orgId,
        prev.version
      )
    );

    // 3. Replace splits if provided or funding mode changed
    if (d.splits !== undefined || nextFunding !== prev.funding_source) {
      statements.push(
        c.env.DB.prepare('DELETE FROM transaction_splits WHERE transaction_id = ? AND org_id = ?').bind(
          txId,
          orgId
        )
      );
      if (nextType === 'expense' && nextFunding === 'member_split' && d.splits && d.splits.length > 0) {
        let allocatedBase = 0;
        d.splits.forEach((sp, idx) => {
          const spBase =
            idx === d.splits!.length - 1
              ? Math.max(0, nextBaseCents - allocatedBase)
              : Math.round(sp.amount_cents * nextRate);
          allocatedBase += spBase;
          statements.push(
            c.env.DB.prepare(
              `INSERT INTO transaction_splits (id, org_id, transaction_id, user_id, share_mode, share_value, amount_cents, base_amount_cents)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              generateId('spl'),
              orgId,
              txId,
              sp.user_id,
              sp.share_mode,
              sp.share_value,
              sp.amount_cents,
              spBase
            )
          );
        });
      }
    }

    // 4. Apply new account balance deltas
    const nextDeltas = computeAccountDeltas(
      {
        type: nextType,
        account_id: nextAccountId,
        to_account_id: nextToAccountId,
        currency: nextCurrency,
        amount_cents: nextAmountCents,
        base_amount_cents: nextBaseCents,
        fee_cents: nextFeeCents,
        funding_source: nextFunding,
      },
      accountsMap,
      org.base_currency,
      rateMap,
      1
    );
    for (const delta of nextDeltas) {
      statements.push(
        c.env.DB.prepare(
          'UPDATE accounts SET balance_cents = balance_cents + ?, updated_at = ? WHERE id = ? AND org_id = ?'
        ).bind(delta.deltaCents, now, delta.accountId, orgId)
      );
    }

    await c.env.DB.batch(statements);

    await writeAuditLog(c.env, {
      orgId,
      actorUserId: user.id,
      action: 'update',
      entityType: 'transaction',
      entityId: txId,
      summary: `修改账单 ${nextCurrency} ${(nextAmountCents / 100).toFixed(2)}${nextNote ? ` · ${nextNote}` : ''}`,
      before: { amount_cents: prev.amount_cents, currency: prev.currency, note: prev.note },
      after: { amount_cents: nextAmountCents, currency: nextCurrency, note: nextNote },
    });

    await broadcastOrgEvent(c.env, orgId, {
      type: 'tx:changed',
      actorId: user.id,
      actorName: user.name,
      summary: `${user.name} 更新了一笔账单`,
      entityId: txId,
    });

    const updatedRow = await c.env.DB.prepare('SELECT * FROM transactions WHERE id = ?')
      .bind(txId)
      .first<Record<string, unknown>>();
    const [transaction] = updatedRow ? await attachSplitsAndRefunds(c.env, orgId, [updatedRow]) : [];
    return c.json({ transaction });
  }
);

// Soft delete transaction
txRoutes.delete(
  '/orgs/:orgId/transactions/:txId',
  requireAuth,
  requireOrgRole('member'),
  async (c) => {
    const orgId = c.get('orgId')!;
    const user = c.get('user');
    const orgRole = c.get('orgRole')!;
    const txId = c.req.param('txId')!;

    const row = await c.env.DB.prepare(
      'SELECT * FROM transactions WHERE id = ? AND org_id = ? AND is_deleted = 0'
    )
      .bind(txId, orgId)
      .first<Record<string, unknown>>();
    if (!row) return c.json({ error: '账单不存在' }, 404);

    const tx = hydrateTransactionRow(row);
    if (tx.recorded_by !== user.id && !hasRole(orgRole, 'admin')) {
      return c.json({ error: '仅管理员或创建人可删除该账单' }, 403);
    }

    const org = await c.env.DB.prepare('SELECT base_currency FROM organizations WHERE id = ?')
      .bind(orgId)
      .first<{ base_currency: string }>();
    if (!org) return c.json({ error: '组织不存在' }, 404);

    const [accountsMap, rateMap] = await Promise.all([
      loadAccountsMap(c.env, orgId),
      loadOrgRateMap(c.env, orgId, org.base_currency),
    ]);

    const now = new Date().toISOString();
    const statements: D1PreparedStatement[] = [
      c.env.DB.prepare(
        'UPDATE transactions SET is_deleted = 1, version = version + 1, updated_at = ? WHERE id = ? AND org_id = ?'
      ).bind(now, txId, orgId),
    ];

    const reverseDeltas = computeAccountDeltas(tx, accountsMap, org.base_currency, rateMap, -1);
    for (const delta of reverseDeltas) {
      statements.push(
        c.env.DB.prepare(
          'UPDATE accounts SET balance_cents = balance_cents + ?, updated_at = ? WHERE id = ? AND org_id = ?'
        ).bind(delta.deltaCents, now, delta.accountId, orgId)
      );
    }

    // If deleting a reimbursement payout, revert linked advances back to pending
    if (tx.type === 'reimbursement_payout') {
      statements.push(
        c.env.DB.prepare(
          `UPDATE transactions SET reimbursement_status = 'pending', reimbursed_by_tx_id = NULL, updated_at = ?
           WHERE org_id = ? AND reimbursed_by_tx_id = ?`
        ).bind(now, orgId, txId)
      );
    }

    await c.env.DB.batch(statements);

    await writeAuditLog(c.env, {
      orgId,
      actorUserId: user.id,
      action: 'delete',
      entityType: 'transaction',
      entityId: txId,
      summary: `删除账单 ${tx.currency} ${(tx.amount_cents / 100).toFixed(2)}${tx.note ? ` · ${tx.note}` : ''}`,
    });

    await broadcastOrgEvent(c.env, orgId, {
      type: 'tx:changed',
      actorId: user.id,
      actorName: user.name,
      summary: `${user.name} 删除了一笔账单`,
      entityId: txId,
    });

    return c.json({ ok: true });
  }
);

// Restore soft-deleted transaction
txRoutes.post(
  '/orgs/:orgId/transactions/:txId/restore',
  requireAuth,
  requireOrgRole('admin'),
  async (c) => {
    const orgId = c.get('orgId')!;
    const user = c.get('user');
    const txId = c.req.param('txId')!;

    const row = await c.env.DB.prepare(
      'SELECT * FROM transactions WHERE id = ? AND org_id = ? AND is_deleted = 1'
    )
      .bind(txId, orgId)
      .first<Record<string, unknown>>();
    if (!row) return c.json({ error: '未找到已删除账单' }, 404);

    const tx = hydrateTransactionRow(row);
    const org = await c.env.DB.prepare('SELECT base_currency FROM organizations WHERE id = ?')
      .bind(orgId)
      .first<{ base_currency: string }>();
    if (!org) return c.json({ error: '组织不存在' }, 404);

    const [accountsMap, rateMap] = await Promise.all([
      loadAccountsMap(c.env, orgId),
      loadOrgRateMap(c.env, orgId, org.base_currency),
    ]);

    const now = new Date().toISOString();
    const statements: D1PreparedStatement[] = [
      c.env.DB.prepare(
        'UPDATE transactions SET is_deleted = 0, version = version + 1, updated_at = ? WHERE id = ? AND org_id = ?'
      ).bind(now, txId, orgId),
    ];

    const deltas = computeAccountDeltas(tx, accountsMap, org.base_currency, rateMap, 1);
    for (const delta of deltas) {
      statements.push(
        c.env.DB.prepare(
          'UPDATE accounts SET balance_cents = balance_cents + ?, updated_at = ? WHERE id = ? AND org_id = ?'
        ).bind(delta.deltaCents, now, delta.accountId, orgId)
      );
    }

    await c.env.DB.batch(statements);

    await writeAuditLog(c.env, {
      orgId,
      actorUserId: user.id,
      action: 'restore',
      entityType: 'transaction',
      entityId: txId,
      summary: `恢复账单 ${tx.currency} ${(tx.amount_cents / 100).toFixed(2)}`,
    });

    await broadcastOrgEvent(c.env, orgId, {
      type: 'tx:changed',
      actorId: user.id,
      actorName: user.name,
      summary: `${user.name} 恢复了一笔账单`,
      entityId: txId,
    });

    return c.json({ ok: true });
  }
);

// Collaborative Clearing Summary (Team Reimbursements + AA Split Settlements)
txRoutes.get('/orgs/:orgId/clearing', requireAuth, requireOrgRole('viewer'), async (c) => {
  const orgId = c.get('orgId')!;
  const data = await computeClearingData(c.env, orgId);
  return c.json(data);
});

// Batch Reimburse pending member advances
txRoutes.post('/orgs/:orgId/reimburse', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = reimburseSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
  }

  const { transaction_ids, account_id, ledger_id, note, occurred_at } = parsed.data;
  const placeholders = transaction_ids.map(() => '?').join(',');

  const [org, account, txRows, refundsRes] = await Promise.all([
    c.env.DB.prepare('SELECT base_currency FROM organizations WHERE id = ?')
      .bind(orgId)
      .first<{ base_currency: string }>(),
    c.env.DB.prepare('SELECT id, name, currency FROM accounts WHERE id = ? AND org_id = ?')
      .bind(account_id, orgId)
      .first<{ id: string; name: string; currency: string }>(),
    c.env.DB.prepare(
      `SELECT * FROM transactions
       WHERE org_id = ? AND is_deleted = 0 AND reimbursement_status = 'pending' AND id IN (${placeholders})`
    )
      .bind(orgId, ...transaction_ids)
      .all<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT parent_tx_id, SUM(base_amount_cents) as total_refund
       FROM transactions
       WHERE org_id = ? AND is_deleted = 0 AND type = 'refund' AND parent_tx_id IN (${placeholders})
       GROUP BY parent_tx_id`
    )
      .bind(orgId, ...transaction_ids)
      .all<{ parent_tx_id: string; total_refund: number }>(),
  ]);

  if (!org) return c.json({ error: '组织不存在' }, 404);
  if (!account) return c.json({ error: '付款账户不存在' }, 404);
  if (txRows.results.length === 0) return c.json({ error: '没有可核销的待报销记录' }, 400);

  const refundByParent = new Map(refundsRes.results.map((r) => [r.parent_tx_id, Number(r.total_refund || 0)]));
  let totalBaseCents = 0;
  let targetLedgerId = ledger_id || String(txRows.results[0].ledger_id);
  const firstPayer = txRows.results[0].payer_user_id ? String(txRows.results[0].payer_user_id) : null;

  for (const r of txRows.results) {
    const refunded = refundByParent.get(String(r.id)) || 0;
    totalBaseCents += Math.max(0, Number(r.base_amount_cents) - refunded);
  }

  const rateMap = await loadOrgRateMap(c.env, orgId, org.base_currency);
  const accountsMap = new Map([[account.id, { id: account.id, currency: account.currency }]]);

  const payoutId = generateId('tx');
  const now = new Date().toISOString();
  const payoutDate = occurred_at || now.slice(0, 19);

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO transactions (
        id, org_id, ledger_id, type, category_id, account_id, to_account_id,
        currency, amount_cents, exchange_rate, base_amount_cents, fee_cents,
        occurred_at, note, tags_json, recorded_by, payer_user_id,
        funding_source, reimbursement_status, reimbursed_by_tx_id, parent_tx_id,
        settlement_to_user_id, attachments_json, version, is_deleted, created_at, updated_at
      ) VALUES (?, ?, ?, 'reimbursement_payout', NULL, ?, NULL, ?, ?, 1, ?, 0, ?, ?, '["报销核销"]', ?, ?, 'org_account', 'none', NULL, NULL, NULL, '[]', 1, 0, ?, ?)`
    ).bind(
      payoutId,
      orgId,
      targetLedgerId,
      account.id,
      org.base_currency,
      totalBaseCents,
      totalBaseCents,
      payoutDate,
      note || `核销 ${txRows.results.length} 笔待报销`,
      user.id,
      firstPayer,
      now,
      now
    ),
  ];

  for (const r of txRows.results) {
    statements.push(
      c.env.DB.prepare(
        `UPDATE transactions
         SET reimbursement_status = 'reimbursed', reimbursed_by_tx_id = ?, version = version + 1, updated_at = ?
         WHERE id = ? AND org_id = ?`
      ).bind(payoutId, now, String(r.id), orgId)
    );
  }

  const deltas = computeAccountDeltas(
    {
      type: 'reimbursement_payout',
      account_id: account.id,
      to_account_id: null,
      currency: org.base_currency,
      amount_cents: totalBaseCents,
      base_amount_cents: totalBaseCents,
      fee_cents: 0,
      funding_source: 'org_account',
    },
    accountsMap,
    org.base_currency,
    rateMap,
    1
  );

  for (const delta of deltas) {
    statements.push(
      c.env.DB.prepare(
        'UPDATE accounts SET balance_cents = balance_cents + ?, updated_at = ? WHERE id = ? AND org_id = ?'
      ).bind(delta.deltaCents, now, delta.accountId, orgId)
    );
  }

  await c.env.DB.batch(statements);

  await writeAuditLog(c.env, {
    orgId,
    actorUserId: user.id,
    action: 'reimburse',
    entityType: 'transaction',
    entityId: payoutId,
    summary: `报销核销 ${txRows.results.length} 笔，共 ${org.base_currency} ${(totalBaseCents / 100).toFixed(2)}（由${account.name}打款）`,
  });

  await broadcastOrgEvent(c.env, orgId, {
    type: 'tx:changed',
    actorId: user.id,
    actorName: user.name,
    summary: `${user.name} 核销了 ${txRows.results.length} 笔报销`,
    entityId: payoutId,
  });

  return c.json({ ok: true, payoutId, totalBaseCents });
});

// Settle AA split debt between two members
txRoutes.post('/orgs/:orgId/settle-debt', requireAuth, requireOrgRole('member'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = settleDebtSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
  }

  const { from_user_id, to_user_id, ledger_id, amount_base_cents, note, occurred_at } = parsed.data;
  if (from_user_id === to_user_id) {
    return c.json({ error: '收付款成员不能相同' }, 400);
  }

  const org = await c.env.DB.prepare('SELECT base_currency FROM organizations WHERE id = ?')
    .bind(orgId)
    .first<{ base_currency: string }>();
  if (!org) return c.json({ error: '组织不存在' }, 404);

  const txId = generateId('tx');
  const now = new Date().toISOString();

  await c.env.DB.prepare(
    `INSERT INTO transactions (
      id, org_id, ledger_id, type, category_id, account_id, to_account_id,
      currency, amount_cents, exchange_rate, base_amount_cents, fee_cents,
      occurred_at, note, tags_json, recorded_by, payer_user_id,
      funding_source, reimbursement_status, reimbursed_by_tx_id, parent_tx_id,
      settlement_to_user_id, attachments_json, version, is_deleted, created_at, updated_at
    ) VALUES (?, ?, ?, 'debt_settlement', NULL, NULL, NULL, ?, ?, 1, ?, 0, ?, ?, '["平账"]', ?, ?, 'member_split', 'none', NULL, NULL, ?, '[]', 1, 0, ?, ?)`
  )
    .bind(
      txId,
      orgId,
      ledger_id,
      org.base_currency,
      amount_base_cents,
      amount_base_cents,
      occurred_at || now.slice(0, 19),
      note,
      user.id,
      from_user_id,
      to_user_id,
      now,
      now
    )
    .run();

  await writeAuditLog(c.env, {
    orgId,
    actorUserId: user.id,
    action: 'settle',
    entityType: 'transaction',
    entityId: txId,
    summary: `AA 平账 ${org.base_currency} ${(amount_base_cents / 100).toFixed(2)}`,
  });

  await broadcastOrgEvent(c.env, orgId, {
    type: 'tx:changed',
    actorId: user.id,
    actorName: user.name,
    summary: `${user.name} 记录了一笔 AA 平账`,
    entityId: txId,
  });

  return c.json({ ok: true, id: txId }, 201);
});

// CSV Export (UTF-8 BOM for clean Excel compatibility)
txRoutes.get('/orgs/:orgId/export.csv', requireAuth, requireOrgRole('viewer'), async (c) => {
  const orgId = c.get('orgId')!;
  const month = c.req.query('month');
  const ledgerId = c.req.query('ledgerId');

  const where = ['t.org_id = ?', 't.is_deleted = 0'];
  const params: unknown[] = [orgId];
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    where.push('substr(t.occurred_at, 1, 7) = ?');
    params.push(month);
  }
  if (ledgerId) {
    where.push('t.ledger_id = ?');
    params.push(ledgerId);
  }

  const [org, rowsRes] = await Promise.all([
    c.env.DB.prepare('SELECT name, base_currency FROM organizations WHERE id = ?')
      .bind(orgId)
      .first<{ name: string; base_currency: string }>(),
    c.env.DB.prepare(
      `SELECT t.*, l.name as ledger_name, c.name as category_name,
              a.name as account_name, u1.name as recorder_name, u2.name as payer_name
       FROM transactions t
       LEFT JOIN ledgers l ON l.id = t.ledger_id
       LEFT JOIN categories c ON c.id = t.category_id
       LEFT JOIN accounts a ON a.id = t.account_id
       LEFT JOIN users u1 ON u1.id = t.recorded_by
       LEFT JOIN users u2 ON u2.id = t.payer_user_id
       WHERE ${where.join(' AND ')}
       ORDER BY t.occurred_at DESC`
    )
      .bind(...params)
      .all<Record<string, unknown>>(),
  ]);

  const esc = (v: unknown) => {
    const s = String(v ?? '');
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };

  const header = [
    '日期',
    '类型',
    '账本',
    '分类',
    '币种',
    '原币金额',
    '汇率',
    `本位币金额(${org?.base_currency || 'CNY'})`,
    '资金方式',
    '报销状态',
    '账户',
    '经手人',
    '记录人',
    '备注',
  ];

  const lines = [header.map(esc).join(',')];
  for (const r of rowsRes.results) {
    lines.push(
      [
        r.occurred_at,
        r.type,
        r.ledger_name || '',
        r.category_name || '',
        r.currency,
        (Number(r.amount_cents) / 100).toFixed(2),
        r.exchange_rate,
        (Number(r.base_amount_cents) / 100).toFixed(2),
        r.funding_source,
        r.reimbursement_status,
        r.account_name || '',
        r.payer_name || '',
        r.recorder_name || '',
        r.note || '',
      ]
        .map(esc)
        .join(',')
    );
  }

  const csv = '\uFEFF' + lines.join('\r\n');
  const filename = `tally-${month || 'all'}.csv`;
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
});

export default txRoutes;
