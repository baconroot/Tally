import { Hono } from 'hono';
import type { AppVariables, Env } from '../types';
import { requireAuth, requireOrgRole } from '../lib/auth';

const statsRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

statsRoutes.get('/orgs/:orgId/stats', requireAuth, requireOrgRole('viewer'), async (c) => {
  const orgId = c.get('orgId')!;
  const mode = (c.req.query('mode') || 'month') as 'month' | 'year' | 'custom';
  const month = c.req.query('month') || new Date().toISOString().slice(0, 7);
  const year = c.req.query('year') || month.slice(0, 4);
  const ledgerId = c.req.query('ledgerId') || '';
  const statsType = (c.req.query('type') || 'expense') as 'expense' | 'income';
  const reimburseAllBooks = c.req.query('reimburseAllBooks') === '1';

  let fromDate = `${month}-01T00:00:00`;
  let toDate = `${month}-31T23:59:59`;
  let daysInRange = 30;

  if (mode === 'month' && /^\d{4}-\d{2}$/.test(month)) {
    const [y, m] = month.split('-').map(Number);
    daysInRange = new Date(y, m, 0).getDate();
    fromDate = `${month}-01T00:00:00`;
    toDate = `${month}-${String(daysInRange).padStart(2, '0')}T23:59:59`;
  } else if (mode === 'year' && /^\d{4}$/.test(year)) {
    daysInRange = 365;
    fromDate = `${year}-01-01T00:00:00`;
    toDate = `${year}-12-31T23:59:59`;
  } else if (mode === 'custom') {
    fromDate = (c.req.query('from') || `${month}-01`) + 'T00:00:00';
    toDate = (c.req.query('to') || `${month}-31`) + 'T23:59:59';
    const d1 = new Date(fromDate).getTime();
    const d2 = new Date(toDate).getTime();
    daysInRange = Math.max(1, Math.ceil((d2 - d1) / (1000 * 60 * 60 * 24)));
  }

  const where = ['t.org_id = ?', 't.is_deleted = 0', 't.occurred_at >= ?', 't.occurred_at <= ?'];
  const params: unknown[] = [orgId, fromDate, toDate];
  if (ledgerId) {
    where.push('t.ledger_id = ?');
    params.push(ledgerId);
  }

  const [txRes, splitsRes, categoriesRes, membersRes, budgetRes, accountsRes, orgRow, ratesRes, afterRangeTxRes, allPendingReimburseRes] =
    await Promise.all([
      c.env.DB.prepare(
        `SELECT t.id, t.type, t.category_id, t.currency, t.amount_cents, t.base_amount_cents,
                t.occurred_at, t.payer_user_id, t.recorded_by, t.funding_source,
                t.reimbursement_status, t.parent_tx_id, p.category_id as parent_category_id
         FROM transactions t
         LEFT JOIN transactions p ON p.id = t.parent_tx_id
         WHERE ${where.join(' AND ')}
         ORDER BY t.occurred_at ASC`
      )
        .bind(...params)
        .all<{
          id: string;
          type: string;
          category_id: string | null;
          currency: string;
          amount_cents: number;
          base_amount_cents: number;
          occurred_at: string;
          payer_user_id: string | null;
          recorded_by: string;
          funding_source: string;
          reimbursement_status: string;
          parent_tx_id: string | null;
          parent_category_id: string | null;
        }>(),

      c.env.DB.prepare(
        `SELECT s.transaction_id, s.user_id, s.base_amount_cents
         FROM transaction_splits s
         JOIN transactions t ON t.id = s.transaction_id
         WHERE ${where.join(' AND ')}`
      )
        .bind(...params)
        .all<{ transaction_id: string; user_id: string; base_amount_cents: number }>(),

      c.env.DB.prepare('SELECT id, name, icon, color, type FROM categories WHERE org_id = ?')
        .bind(orgId)
        .all<{ id: string; name: string; icon: string; color: string; type: string }>(),

      c.env.DB.prepare(
        `SELECT m.user_id, COALESCE(NULLIF(m.nickname, ''), u.name) as name, u.avatar_color, u.avatar_url
         FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ?`
      )
        .bind(orgId)
        .all<{ user_id: string; name: string; avatar_color: string; avatar_url?: string | null }>(),

      ledgerId
        ? c.env.DB.prepare('SELECT monthly_budget_cents as budget FROM ledgers WHERE id = ? AND org_id = ?')
            .bind(ledgerId, orgId)
            .first<{ budget: number }>()
        : c.env.DB.prepare(
            'SELECT SUM(monthly_budget_cents) as budget FROM ledgers WHERE org_id = ? AND is_archived = 0'
          )
            .bind(orgId)
            .first<{ budget: number }>(),

      c.env.DB.prepare(
        'SELECT type, currency, balance_cents, include_in_net_worth FROM accounts WHERE org_id = ? AND is_archived = 0'
      )
        .bind(orgId)
        .all<{ type: string; currency: string; balance_cents: number; include_in_net_worth: number }>(),

      c.env.DB.prepare('SELECT base_currency FROM organizations WHERE id = ?')
        .bind(orgId)
        .first<{ base_currency: string }>(),

      c.env.DB.prepare('SELECT from_currency, to_currency, rate FROM exchange_rates WHERE org_id = ?')
        .bind(orgId)
        .all<{ from_currency: string; to_currency: string; rate: number }>(),

      // Sum net cashflow AFTER toDate so net worth trend aligns with current balances
      c.env.DB.prepare(
        `SELECT type, funding_source, SUM(base_amount_cents) as total
         FROM transactions
         WHERE org_id = ? AND is_deleted = 0 AND occurred_at > ?
         GROUP BY type, funding_source`
      )
        .bind(orgId, toDate)
        .all<{ type: string; funding_source: string; total: number }>(),

      // Optional: all-time, all-ledger pending reimbursement pool (net of refunds)
      reimburseAllBooks
        ? c.env.DB.prepare(
            `SELECT t.id, t.base_amount_cents,
                    COALESCE((SELECT SUM(r.base_amount_cents) FROM transactions r
                              WHERE r.org_id = t.org_id AND r.is_deleted = 0 AND r.type = 'refund' AND r.parent_tx_id = t.id), 0) as refunded
             FROM transactions t
             WHERE t.org_id = ? AND t.is_deleted = 0 AND t.type = 'expense'
               AND t.funding_source = 'member_advance' AND t.reimbursement_status = 'pending'`
          )
            .bind(orgId)
            .all<{ id: string; base_amount_cents: number; refunded: number }>()
        : Promise.resolve({ results: [] as Array<{ id: string; base_amount_cents: number; refunded: number }> }),
    ]);

  const catMap = new Map(categoriesRes.results.map((cat) => [cat.id, cat]));
  const memberMap = new Map(
    membersRes.results.map((m) => [
      m.user_id,
      {
        user_id: m.user_id,
        name: m.name,
        avatar_color: m.avatar_color,
        avatar_url: m.avatar_url ?? null,
        paid_base_cents: 0,
        split_consumed_base_cents: 0,
        advance_pending_base_cents: 0,
        count: 0,
      },
    ])
  );

  let expenseBase = 0;
  let incomeBase = 0;
  let refundBase = 0;
  let txCount = 0;
  let reimbursePendingBase = 0;
  let reimburseDoneBase = 0;
  let reimbursePayoutBase = 0;
  let transferBase = 0;
  let splitBase = 0;
  let settlementBase = 0;

  const calendar: Record<string, { expense_base_cents: number; income_base_cents: number; count: number }> = {};
  const trendMap = new Map<
    string,
    { key: string; label: string; expense_base_cents: number; income_base_cents: number; account_delta_base_cents: number }
  >();

  // Pre-fill trend buckets so charts have smooth continuous axis
  if (mode === 'month' && /^\d{4}-\d{2}$/.test(month)) {
    const mm = Number(month.slice(5, 7));
    for (let day = 1; day <= daysInRange; day++) {
      const dd = String(day).padStart(2, '0');
      const key = `${month}-${dd}`;
      trendMap.set(key, {
        key,
        label: `${mm}-${day}`,
        expense_base_cents: 0,
        income_base_cents: 0,
        account_delta_base_cents: 0,
      });
    }
  } else if (mode === 'year' && /^\d{4}$/.test(year)) {
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, '0');
      const key = `${year}-${mm}`;
      trendMap.set(key, {
        key,
        label: `${m}月`,
        expense_base_cents: 0,
        income_base_cents: 0,
        account_delta_base_cents: 0,
      });
    }
  }

  const expCatTotals = new Map<string, { amount: number; count: number }>();
  const incCatTotals = new Map<string, { amount: number; count: number }>();
  const currencyTotals = new Map<
    string,
    { currency: string; expense_cents: number; income_cents: number; expense_base_cents: number; income_base_cents: number; count: number }
  >();

  for (const tx of txRes.results) {
    const dateKey = tx.occurred_at.slice(0, 10);
    const bucketKey = mode === 'year' ? tx.occurred_at.slice(0, 7) : dateKey;
    const amt = Number(tx.base_amount_cents || 0);
    const origAmt = Number(tx.amount_cents || 0);

    if (!trendMap.has(bucketKey)) {
      trendMap.set(bucketKey, {
        key: bucketKey,
        label: mode === 'year' ? `${Number(bucketKey.slice(5, 7))}月` : bucketKey.slice(5),
        expense_base_cents: 0,
        income_base_cents: 0,
        account_delta_base_cents: 0,
      });
    }
    const bucket = trendMap.get(bucketKey)!;

    if (tx.type === 'transfer') {
      transferBase += amt;
      continue;
    }
    if (tx.type === 'reimbursement_payout') {
      reimbursePayoutBase += amt;
      bucket.account_delta_base_cents -= amt;
      continue;
    }
    if (tx.type === 'debt_settlement') {
      settlementBase += amt;
      continue;
    }
    if (tx.type !== 'expense' && tx.type !== 'income' && tx.type !== 'refund') continue;

    if (!calendar[dateKey]) {
      calendar[dateKey] = { expense_base_cents: 0, income_base_cents: 0, count: 0 };
    }

    if (!currencyTotals.has(tx.currency)) {
      currencyTotals.set(tx.currency, {
        currency: tx.currency,
        expense_cents: 0,
        income_cents: 0,
        expense_base_cents: 0,
        income_base_cents: 0,
        count: 0,
      });
    }
    const curBucket = currencyTotals.get(tx.currency)!;
    const payerId = tx.payer_user_id || tx.recorded_by;

    if (tx.type === 'expense') {
      expenseBase += amt;
      txCount++;
      calendar[dateKey].expense_base_cents += amt;
      calendar[dateKey].count++;
      bucket.expense_base_cents += amt;
      if (tx.funding_source === 'org_account') {
        bucket.account_delta_base_cents -= amt;
      } else if (tx.funding_source === 'member_advance') {
        if (tx.reimbursement_status === 'reimbursed') reimburseDoneBase += amt;
        else reimbursePendingBase += amt;
      } else if (tx.funding_source === 'member_split') {
        splitBase += amt;
      }
      curBucket.expense_cents += origAmt;
      curBucket.expense_base_cents += amt;
      curBucket.count++;

      const cid = tx.category_id || '__uncategorized__';
      const prev = expCatTotals.get(cid) || { amount: 0, count: 0 };
      expCatTotals.set(cid, { amount: prev.amount + amt, count: prev.count + 1 });

      const mem = memberMap.get(payerId);
      if (mem) {
        mem.paid_base_cents += amt;
        mem.count++;
        if (tx.funding_source === 'member_advance' && tx.reimbursement_status === 'pending') {
          mem.advance_pending_base_cents += amt;
        }
      }
    } else if (tx.type === 'refund') {
      refundBase += amt;
      expenseBase -= amt;
      calendar[dateKey].expense_base_cents -= amt;
      bucket.expense_base_cents -= amt;
      if (tx.funding_source === 'org_account') {
        bucket.account_delta_base_cents += amt;
      }
      curBucket.expense_cents -= origAmt;
      curBucket.expense_base_cents -= amt;

      const cid = tx.parent_category_id || tx.category_id || '__uncategorized__';
      const prev = expCatTotals.get(cid) || { amount: 0, count: 0 };
      expCatTotals.set(cid, { amount: prev.amount - amt, count: prev.count });

      const mem = memberMap.get(payerId);
      if (mem) {
        mem.paid_base_cents -= amt;
      }
    } else if (tx.type === 'income') {
      incomeBase += amt;
      txCount++;
      calendar[dateKey].income_base_cents += amt;
      calendar[dateKey].count++;
      bucket.income_base_cents += amt;
      bucket.account_delta_base_cents += amt;
      curBucket.income_cents += origAmt;
      curBucket.income_base_cents += amt;
      curBucket.count++;

      const cid = tx.category_id || '__uncategorized__';
      const prev = incCatTotals.get(cid) || { amount: 0, count: 0 };
      incCatTotals.set(cid, { amount: prev.amount + amt, count: prev.count + 1 });
    }
  }

  for (const sp of splitsRes.results) {
    const mem = memberMap.get(sp.user_id);
    if (mem) {
      mem.split_consumed_base_cents += Number(sp.base_amount_cents || 0);
    }
  }

  const buildCategoryBreakdown = (
    sourceMap: Map<string, { amount: number; count: number }>,
    denom: number
  ) =>
    Array.from(sourceMap.entries())
      .filter(([, v]) => v.amount > 0)
      .map(([cid, v]) => {
        const cat = catMap.get(cid);
        return {
          category_id: cid,
          name: cat?.name || '未分类',
          icon: cat?.icon || 'tag',
          color: cat?.color || '#DF6E5B',
          amount_base_cents: v.amount,
          count: v.count,
          percent: denom > 0 ? Number(((v.amount / denom) * 100).toFixed(1)) : 0,
        };
      })
      .sort((a, b) => b.amount_base_cents - a.amount_base_cents);

  const byCategoryExpense = buildCategoryBreakdown(expCatTotals, Math.max(0, expenseBase));
  const byCategoryIncome = buildCategoryBreakdown(incCatTotals, Math.max(0, incomeBase));
  const byCategory = statsType === 'income' ? byCategoryIncome : byCategoryExpense;

  const byMember = Array.from(memberMap.values()).sort(
    (a, b) => b.paid_base_cents - a.paid_base_cents
  );

  const byCurrency = Array.from(currencyTotals.values()).sort(
    (a, b) => b.expense_base_cents + b.income_base_cents - (a.expense_base_cents + a.income_base_cents)
  );

  const trendBuckets = Array.from(trendMap.values());
  const trend = trendBuckets.map((t) => ({
    key: t.key,
    label: t.label,
    expense_base_cents: Math.max(0, t.expense_base_cents),
    income_base_cents: t.income_base_cents,
    net_base_cents: t.income_base_cents - Math.max(0, t.expense_base_cents),
  }));

  // Compute current org assets/liabilities & reconstruct net worth trend over the selected period
  const baseCur = orgRow?.base_currency || 'CNY';
  const rateMap = new Map<string, number>();
  for (const r of ratesRes.results) {
    if (r.to_currency === baseCur) rateMap.set(r.from_currency, Number(r.rate));
  }
  let currentAssetsBase = 0;
  let currentLiabilitiesBase = 0;
  for (const acc of accountsRes.results) {
    if (!acc.include_in_net_worth) continue;
    const rate = acc.currency === baseCur ? 1 : rateMap.get(acc.currency) ?? 1;
    const val = Math.round(Number(acc.balance_cents || 0) * rate);
    const isLiability = acc.type === 'credit' || acc.type === 'payable';
    if (isLiability || val < 0) currentLiabilitiesBase += Math.abs(val);
    else currentAssetsBase += val;
  }

  let afterDelta = 0;
  for (const row of afterRangeTxRes.results) {
    const val = Number(row.total || 0);
    if (row.type === 'income' || (row.type === 'refund' && row.funding_source === 'org_account')) {
      afterDelta += val;
    } else if (
      (row.type === 'expense' && row.funding_source === 'org_account') ||
      row.type === 'reimbursement_payout'
    ) {
      afterDelta -= val;
    }
  }

  const endNetBase = currentAssetsBase - currentLiabilitiesBase - afterDelta;
  const endAssetsBase = Math.max(0, currentAssetsBase - afterDelta);
  const netWorthTrendReversed: Array<{
    key: string;
    label: string;
    net_base_cents: number;
    assets_base_cents: number;
    liabilities_base_cents: number;
  }> = [];

  let runningNet = endNetBase;
  let runningAssets = endAssetsBase;
  for (let i = trendBuckets.length - 1; i >= 0; i--) {
    const b = trendBuckets[i];
    netWorthTrendReversed.push({
      key: b.key,
      label: b.label,
      net_base_cents: runningNet,
      assets_base_cents: Math.max(0, runningAssets),
      liabilities_base_cents: currentLiabilitiesBase,
    });
    runningNet -= b.account_delta_base_cents;
    runningAssets -= b.account_delta_base_cents;
  }
  const netWorthTrend = netWorthTrendReversed.reverse();

  const budgetBaseCents = Number(budgetRes?.budget || 0) * (mode === 'year' ? 12 : 1);

  const finalReimbursePendingBase = reimburseAllBooks
    ? allPendingReimburseRes.results.reduce(
        (sum, r) => sum + Math.max(0, Number(r.base_amount_cents || 0) - Number(r.refunded || 0)),
        0
      )
    : reimbursePendingBase;

  return c.json({
    summary: {
      expense_base_cents: Math.max(0, expenseBase),
      income_base_cents: Math.max(0, incomeBase),
      net_base_cents: Math.max(0, incomeBase) - Math.max(0, expenseBase),
      refund_base_cents: refundBase,
      tx_count: txCount,
      daily_avg_expense_base_cents: Math.round(Math.max(0, expenseBase) / Math.max(1, daysInRange)),
      budget_base_cents: budgetBaseCents,
      reimburse_pending_base_cents: finalReimbursePendingBase,
      reimburse_done_base_cents: reimburseDoneBase,
      reimburse_payout_base_cents: reimbursePayoutBase,
      transfer_base_cents: transferBase,
      split_base_cents: splitBase,
      settlement_base_cents: settlementBase,
    },
    trend,
    netWorthTrend,
    byCategory,
    byCategoryExpense,
    byCategoryIncome,
    byMember,
    byCurrency,
    calendar,
  });
});

export default statsRoutes;
