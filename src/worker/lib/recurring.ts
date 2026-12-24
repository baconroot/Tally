import type { RecurringRule } from '@shared/types';
import type { Env } from '../types';
import { computeAccountDeltas, loadAccountsMap, loadOrgRateMap } from './balance';
import { generateId } from './crypto';
import { broadcastOrgEvent, writeAuditLog } from './realtime';

function advanceDate(dateStr: string, frequency: RecurringRule['frequency']): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (frequency === 'daily') {
    dt.setUTCDate(dt.getUTCDate() + 1);
  } else if (frequency === 'weekly') {
    dt.setUTCDate(dt.getUTCDate() + 7);
  } else if (frequency === 'monthly') {
    dt.setUTCMonth(dt.getUTCMonth() + 1);
  } else if (frequency === 'yearly') {
    dt.setUTCFullYear(dt.getUTCFullYear() + 1);
  }
  return dt.toISOString().slice(0, 10);
}

export async function runDueRecurringRules(env: Env, onlyOrgId?: string): Promise<number> {
  const today = new Date().toISOString().slice(0, 10);
  const query = onlyOrgId
    ? env.DB.prepare(
        'SELECT * FROM recurring_rules WHERE is_active = 1 AND next_run_date <= ? AND org_id = ?'
      ).bind(today, onlyOrgId)
    : env.DB.prepare(
        'SELECT * FROM recurring_rules WHERE is_active = 1 AND next_run_date <= ?'
      ).bind(today);

  const rulesRes = await query.all<RecurringRule>();
  let generatedCount = 0;

  for (const rule of rulesRes.results) {
    const org = await env.DB.prepare('SELECT base_currency FROM organizations WHERE id = ?')
      .bind(rule.org_id)
      .first<{ base_currency: string }>();
    if (!org) continue;

    const [accountsMap, rateMap] = await Promise.all([
      loadAccountsMap(env, rule.org_id),
      loadOrgRateMap(env, rule.org_id, org.base_currency),
    ]);

    const rate =
      rule.currency === org.base_currency
        ? 1
        : rateMap.get(rule.currency) || rule.exchange_rate || 1;
    const baseAmountCents = Math.round(rule.amount_cents * rate);
    const now = new Date().toISOString();
    const txId = generateId('tx');
    const nextRunDate = advanceDate(rule.next_run_date, rule.frequency);
    const reimbursementStatus =
      rule.type === 'expense' && rule.funding_source === 'member_advance' ? 'pending' : 'none';

    const statements: D1PreparedStatement[] = [
      env.DB.prepare(
        `INSERT INTO transactions (
          id, org_id, ledger_id, type, category_id, account_id, to_account_id,
          currency, amount_cents, exchange_rate, base_amount_cents, fee_cents,
          occurred_at, note, tags_json, recorded_by, payer_user_id,
          funding_source, reimbursement_status, reimbursed_by_tx_id, parent_tx_id,
          settlement_to_user_id, attachments_json, version, is_deleted, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 0, ?, ?, '["周期"]', ?, ?, ?, ?, NULL, NULL, NULL, '[]', 1, 0, ?, ?)`
      ).bind(
        txId,
        rule.org_id,
        rule.ledger_id,
        rule.type,
        rule.category_id,
        rule.account_id,
        rule.currency,
        rule.amount_cents,
        rate,
        baseAmountCents,
        `${rule.next_run_date}T09:00:00`,
        rule.note || rule.name,
        rule.created_by,
        rule.payer_user_id,
        rule.funding_source,
        reimbursementStatus,
        now,
        now
      ),
      env.DB.prepare('UPDATE recurring_rules SET next_run_date = ? WHERE id = ?').bind(
        nextRunDate,
        rule.id
      ),
    ];

    const deltas = computeAccountDeltas(
      {
        type: rule.type,
        account_id: rule.account_id,
        to_account_id: null,
        currency: rule.currency,
        amount_cents: rule.amount_cents,
        base_amount_cents: baseAmountCents,
        fee_cents: 0,
        funding_source: rule.funding_source,
      },
      accountsMap,
      org.base_currency,
      rateMap,
      1
    );

    for (const d of deltas) {
      statements.push(
        env.DB.prepare(
          'UPDATE accounts SET balance_cents = balance_cents + ?, updated_at = ? WHERE id = ? AND org_id = ?'
        ).bind(d.deltaCents, now, d.accountId, rule.org_id)
      );
    }

    await env.DB.batch(statements);
    await writeAuditLog(env, {
      orgId: rule.org_id,
      actorUserId: rule.created_by,
      action: 'create',
      entityType: 'transaction',
      entityId: txId,
      summary: `周期入账：${rule.name}`,
    });
    await broadcastOrgEvent(env, rule.org_id, {
      type: 'tx:changed',
      actorId: rule.created_by,
      actorName: '周期记账',
      summary: `周期入账 · ${rule.name}`,
      entityId: txId,
    });
    generatedCount++;
  }

  return generatedCount;
}
