import { getDefaultExchangeRate } from '@shared/currencies';
import type {
  Account,
  MemberClearingSummary,
  SettlementTransfer,
  Transaction,
  TransactionSplit,
} from '@shared/types';
import type { Env } from '../types';
import { getLiveRatesForBase, getOrgCustomRateOverrides } from './rates';

export interface TxBalanceFields {
  type: string;
  account_id: string | null;
  to_account_id: string | null;
  currency: string;
  amount_cents: number;
  base_amount_cents: number;
  fee_cents: number;
  funding_source: string;
}

/**
 * Converts a transaction amount into the target account's currency.
 */
export function amountInAccountCurrency(
  tx: { currency: string; amount_cents: number; base_amount_cents: number },
  accountCurrency: string,
  orgBaseCurrency: string,
  rateToBaseMap: Map<string, number>
): number {
  if (tx.currency === accountCurrency) return tx.amount_cents;
  if (accountCurrency === orgBaseCurrency) return tx.base_amount_cents;
  const accRateToBase =
    rateToBaseMap.get(accountCurrency) ?? getDefaultExchangeRate(accountCurrency, orgBaseCurrency);
  if (!accRateToBase || accRateToBase <= 0) return tx.base_amount_cents;
  return Math.round(tx.base_amount_cents / accRateToBase);
}

/**
 * Computes balance deltas per account ID for a transaction.
 * Multiply by -1 when reversing an existing transaction.
 */
export function computeAccountDeltas(
  tx: TxBalanceFields,
  accountsMap: Map<string, Pick<Account, 'id' | 'currency'>>,
  orgBaseCurrency: string,
  rateToBaseMap: Map<string, number>,
  sign: 1 | -1 = 1
): Array<{ accountId: string; deltaCents: number }> {
  const deltas: Array<{ accountId: string; deltaCents: number }> = [];

  const getAmt = (accId: string, overrideAmountCents?: number): number => {
    const acc = accountsMap.get(accId);
    if (!acc) return overrideAmountCents ?? tx.amount_cents;
    const rawCents = overrideAmountCents ?? tx.amount_cents;
    const baseCents =
      overrideAmountCents !== undefined && tx.amount_cents > 0
        ? Math.round((tx.base_amount_cents * overrideAmountCents) / tx.amount_cents)
        : tx.base_amount_cents;
    return amountInAccountCurrency(
      { currency: tx.currency, amount_cents: rawCents, base_amount_cents: baseCents },
      acc.currency,
      orgBaseCurrency,
      rateToBaseMap
    );
  };

  if (tx.type === 'expense') {
    // Only debit org account if funding_source is org_account (or account_id explicitly linked to org_account)
    if (tx.funding_source === 'org_account' && tx.account_id) {
      deltas.push({
        accountId: tx.account_id,
        deltaCents: -getAmt(tx.account_id) * sign,
      });
    }
  } else if (tx.type === 'income') {
    if (tx.account_id) {
      deltas.push({
        accountId: tx.account_id,
        deltaCents: getAmt(tx.account_id) * sign,
      });
    }
  } else if (tx.type === 'refund') {
    if (tx.funding_source === 'org_account' && tx.account_id) {
      deltas.push({
        accountId: tx.account_id,
        deltaCents: getAmt(tx.account_id) * sign,
      });
    }
  } else if (tx.type === 'reimbursement_payout') {
    if (tx.account_id) {
      deltas.push({
        accountId: tx.account_id,
        deltaCents: -getAmt(tx.account_id) * sign,
      });
    }
  } else if (tx.type === 'transfer') {
    if (tx.account_id) {
      const outAmt = getAmt(tx.account_id, tx.amount_cents + (tx.fee_cents || 0));
      deltas.push({ accountId: tx.account_id, deltaCents: -outAmt * sign });
    }
    if (tx.to_account_id) {
      const inAmt = getAmt(tx.to_account_id, tx.amount_cents);
      deltas.push({ accountId: tx.to_account_id, deltaCents: inAmt * sign });
    }
  }

  return deltas;
}

export async function loadOrgRateMap(
  env: Env,
  orgId: string,
  baseCurrency: string
): Promise<Map<string, number>> {
  const base = baseCurrency.toUpperCase();
  const [live, customMap, rows] = await Promise.all([
    getLiveRatesForBase(env, base),
    getOrgCustomRateOverrides(env, orgId, base),
    env.DB.prepare(
      'SELECT from_currency, rate FROM exchange_rates WHERE org_id = ? AND to_currency = ?'
    )
      .bind(orgId, base)
      .all<{ from_currency: string; rate: number }>(),
  ]);

  const map = new Map<string, number>();
  map.set(base, 1);

  // Start with D1 rows as baseline
  for (const r of rows.results) {
    map.set(r.from_currency.toUpperCase(), r.rate);
  }
  // Overlay live real-time market rates
  for (const [code, rate] of Object.entries(live.rates)) {
    if (rate > 0) map.set(code.toUpperCase(), rate);
  }
  // Respect explicit admin custom rate overrides
  for (const [code, entry] of Object.entries(customMap)) {
    if (entry?.rate > 0) map.set(code.toUpperCase(), entry.rate);
  }
  return map;
}

export async function loadAccountsMap(
  env: Env,
  orgId: string
): Promise<Map<string, Pick<Account, 'id' | 'currency'>>> {
  const rows = await env.DB.prepare('SELECT id, currency FROM accounts WHERE org_id = ?')
    .bind(orgId)
    .all<{ id: string; currency: string }>();
  return new Map(rows.results.map((r) => [r.id, r]));
}

export function hydrateTransactionRow(
  row: Record<string, unknown>,
  splits?: TransactionSplit[],
  refundedBaseCents?: number
): Transaction {
  let tags: string[] = [];
  let attachments = [];
  try {
    tags = JSON.parse(String(row.tags_json || '[]'));
  } catch {
    tags = [];
  }
  try {
    attachments = JSON.parse(String(row.attachments_json || '[]'));
  } catch {
    attachments = [];
  }

  return {
    id: String(row.id),
    org_id: String(row.org_id),
    ledger_id: String(row.ledger_id),
    type: row.type as Transaction['type'],
    category_id: row.category_id ? String(row.category_id) : null,
    account_id: row.account_id ? String(row.account_id) : null,
    to_account_id: row.to_account_id ? String(row.to_account_id) : null,
    currency: String(row.currency),
    amount_cents: Number(row.amount_cents),
    exchange_rate: Number(row.exchange_rate),
    base_amount_cents: Number(row.base_amount_cents),
    fee_cents: Number(row.fee_cents || 0),
    occurred_at: String(row.occurred_at),
    note: String(row.note || ''),
    tags,
    recorded_by: String(row.recorded_by),
    payer_user_id: row.payer_user_id ? String(row.payer_user_id) : null,
    funding_source: row.funding_source as Transaction['funding_source'],
    reimbursement_status: row.reimbursement_status as Transaction['reimbursement_status'],
    reimbursed_by_tx_id: row.reimbursed_by_tx_id ? String(row.reimbursed_by_tx_id) : null,
    parent_tx_id: row.parent_tx_id ? String(row.parent_tx_id) : null,
    settlement_to_user_id: row.settlement_to_user_id ? String(row.settlement_to_user_id) : null,
    attachments,
    version: Number(row.version || 1),
    is_deleted: Number(row.is_deleted || 0),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    splits,
    refunded_base_cents: refundedBaseCents,
  };
}

/**
 * Computes both:
 * 1) Team Reimbursement Pool (member_advance + pending)
 * 2) AA / Split Member Balances + Minimum-Transfer Debt Simplification
 */
export async function computeClearingData(env: Env, orgId: string): Promise<{
  members: MemberClearingSummary[];
  transfers: SettlementTransfer[];
  pendingReimbursements: Transaction[];
}> {
  const [membersRes, advancesRes, refundsRes, splitTxRes, splitsRes, settlementsRes] = await Promise.all([
    env.DB.prepare(
      `SELECT m.user_id, COALESCE(NULLIF(m.nickname, ''), u.name) as name, u.avatar_color, u.avatar_url
       FROM org_members m JOIN users u ON m.user_id = u.id
       WHERE m.org_id = ? ORDER BY m.joined_at ASC`
    )
      .bind(orgId)
      .all<{ user_id: string; name: string; avatar_color: string; avatar_url?: string | null }>(),

    env.DB.prepare(
      `SELECT * FROM transactions
       WHERE org_id = ? AND is_deleted = 0 AND type = 'expense'
         AND funding_source = 'member_advance' AND reimbursement_status = 'pending'
       ORDER BY occurred_at DESC`
    )
      .bind(orgId)
      .all<Record<string, unknown>>(),

    env.DB.prepare(
      `SELECT parent_tx_id, SUM(base_amount_cents) as total_refund
       FROM transactions
       WHERE org_id = ? AND is_deleted = 0 AND type = 'refund' AND parent_tx_id IS NOT NULL
       GROUP BY parent_tx_id`
    )
      .bind(orgId)
      .all<{ parent_tx_id: string; total_refund: number }>(),

    env.DB.prepare(
      `SELECT id, payer_user_id, base_amount_cents
       FROM transactions
       WHERE org_id = ? AND is_deleted = 0 AND type = 'expense' AND funding_source = 'member_split'`
    )
      .bind(orgId)
      .all<{ id: string; payer_user_id: string | null; base_amount_cents: number }>(),

    env.DB.prepare(
      `SELECT s.transaction_id, s.user_id, s.base_amount_cents
       FROM transaction_splits s
       JOIN transactions t ON t.id = s.transaction_id
       WHERE s.org_id = ? AND t.is_deleted = 0 AND t.type = 'expense' AND t.funding_source = 'member_split'`
    )
      .bind(orgId)
      .all<{ transaction_id: string; user_id: string; base_amount_cents: number }>(),

    env.DB.prepare(
      `SELECT payer_user_id, settlement_to_user_id, base_amount_cents
       FROM transactions
       WHERE org_id = ? AND is_deleted = 0 AND type = 'debt_settlement'`
    )
      .bind(orgId)
      .all<{ payer_user_id: string | null; settlement_to_user_id: string | null; base_amount_cents: number }>(),
  ]);

  const refundByParent = new Map<string, number>();
  for (const r of refundsRes.results) {
    refundByParent.set(r.parent_tx_id, Number(r.total_refund || 0));
  }

  const memberMap = new Map<string, MemberClearingSummary>();
  for (const m of membersRes.results) {
    memberMap.set(m.user_id, {
      user_id: m.user_id,
      name: m.name,
      avatar_color: m.avatar_color,
      avatar_url: m.avatar_url ?? null,
      pending_reimbursement_base_cents: 0,
      pending_reimbursement_count: 0,
      split_paid_base_cents: 0,
      split_owed_base_cents: 0,
      split_net_base_cents: 0,
    });
  }

  const pendingReimbursements: Transaction[] = [];
  for (const row of advancesRes.results) {
    const refunded = refundByParent.get(String(row.id)) || 0;
    const tx = hydrateTransactionRow(row, undefined, refunded);
    const netPending = Math.max(0, tx.base_amount_cents - refunded);
    if (netPending > 0) {
      pendingReimbursements.push(tx);
      const payerId = tx.payer_user_id || tx.recorded_by;
      const summary = memberMap.get(payerId);
      if (summary) {
        summary.pending_reimbursement_base_cents += netPending;
        summary.pending_reimbursement_count += 1;
      }
    }
  }

  // Split paid credits (minus refunds proportionally if any)
  const splitTxMap = new Map<string, { payer: string | null; gross: number; refund: number }>();
  for (const st of splitTxRes.results) {
    const refund = refundByParent.get(st.id) || 0;
    const netPaid = Math.max(0, Number(st.base_amount_cents) - refund);
    splitTxMap.set(st.id, { payer: st.payer_user_id, gross: Number(st.base_amount_cents), refund });
    if (st.payer_user_id) {
      const m = memberMap.get(st.payer_user_id);
      if (m) m.split_paid_base_cents += netPaid;
    }
  }

  // Split owed debits
  for (const sp of splitsRes.results) {
    const txMeta = splitTxMap.get(sp.transaction_id);
    if (!txMeta || txMeta.gross <= 0) continue;
    const ratio = Math.max(0, (txMeta.gross - txMeta.refund) / txMeta.gross);
    const netOwed = Math.round(Number(sp.base_amount_cents) * ratio);
    const m = memberMap.get(sp.user_id);
    if (m) m.split_owed_base_cents += netOwed;
  }

  // Compute initial net balance per member (positive = others owe them; negative = they owe others)
  for (const m of memberMap.values()) {
    m.split_net_base_cents = m.split_paid_base_cents - m.split_owed_base_cents;
  }

  // Apply debt settlements (payer_user_id paid settlement_to_user_id)
  for (const s of settlementsRes.results) {
    const amt = Number(s.base_amount_cents || 0);
    if (s.payer_user_id && memberMap.has(s.payer_user_id)) {
      memberMap.get(s.payer_user_id)!.split_net_base_cents += amt;
    }
    if (s.settlement_to_user_id && memberMap.has(s.settlement_to_user_id)) {
      memberMap.get(s.settlement_to_user_id)!.split_net_base_cents -= amt;
    }
  }

  // Greedy minimum-transfer debt simplification
  const debtors: Array<{ m: MemberClearingSummary; amt: number }> = [];
  const creditors: Array<{ m: MemberClearingSummary; amt: number }> = [];

  for (const m of memberMap.values()) {
    if (m.split_net_base_cents < -1) {
      debtors.push({ m, amt: -m.split_net_base_cents });
    } else if (m.split_net_base_cents > 1) {
      creditors.push({ m, amt: m.split_net_base_cents });
    }
  }

  debtors.sort((a, b) => b.amt - a.amt);
  creditors.sort((a, b) => b.amt - a.amt);

  const transfers: SettlementTransfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const d = debtors[i];
    const c = creditors[j];
    const settleAmt = Math.min(d.amt, c.amt);
    if (settleAmt > 0) {
      transfers.push({
        from_user_id: d.m.user_id,
        from_name: d.m.name,
        from_avatar_color: d.m.avatar_color,
        from_avatar_url: d.m.avatar_url ?? null,
        to_user_id: c.m.user_id,
        to_name: c.m.name,
        to_avatar_color: c.m.avatar_color,
        to_avatar_url: c.m.avatar_url ?? null,
        amount_base_cents: settleAmt,
      });
    }
    d.amt -= settleAmt;
    c.amt -= settleAmt;
    if (d.amt <= 1) i++;
    if (c.amt <= 1) j++;
  }

  return {
    members: Array.from(memberMap.values()),
    transfers,
    pendingReimbursements,
  };
}
