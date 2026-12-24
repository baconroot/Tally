import { CURRENCIES, getDefaultExchangeRate } from '@shared/currencies';
import { DEFAULT_CATEGORIES } from '@shared/defaults';
import type { MemberPreview, Organization, OrgKind } from '@shared/types';
import type { Env } from '../types';
import { generateId } from './crypto';
import { getLiveRatesForBase } from './rates';

/**
 * Seeds default ledger, accounts, full iCost categories, and exchange rates for a space.
 */
export async function bootstrapOrganization(
  env: Env,
  params: {
    orgId: string;
    baseCurrency: string;
    kind?: OrgKind;
  }
): Promise<{ defaultLedgerId: string }> {
  const now = new Date().toISOString();
  const { orgId, baseCurrency, kind = 'group' } = params;
  const statements: D1PreparedStatement[] = [];

  // 1. Default ledger
  const defaultLedgerId = generateId('ldg');
  statements.push(
    env.DB.prepare(
      `INSERT INTO ledgers (id, org_id, name, description, icon, color, currency, monthly_budget_cents, is_default, is_archived, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      defaultLedgerId,
      orgId,
      kind === 'personal' ? '默认账本' : '日常账本',
      '',
      'notebook',
      '#F5B427',
      null,
      0,
      1,
      0,
      0,
      now
    )
  );

  // 2. Starter accounts tailored to personal vs group space
  const starterAccounts =
    kind === 'personal'
      ? [
          { name: '微信零钱', type: 'wechat', icon: 'wechat', color: '#22C55E', sort: 0 },
          { name: '支付宝', type: 'alipay', icon: 'alipay', color: '#007DFF', sort: 1 },
          { name: '储蓄卡', type: 'bank', icon: 'bank-card', color: '#F5B427', sort: 2 },
          { name: '现金', type: 'cash', icon: 'paper-money', color: '#52BC6C', sort: 3 },
        ]
      : [
          { name: '公用银行卡', type: 'bank', icon: 'bank-card', color: '#F5B427', sort: 0 },
          { name: '微信公账', type: 'wechat', icon: 'wechat', color: '#22C55E', sort: 1 },
          { name: '支付宝公账', type: 'alipay', icon: 'alipay', color: '#007DFF', sort: 2 },
          { name: '备用现金', type: 'cash', icon: 'paper-money', color: '#52BC6C', sort: 3 },
        ];

  for (const acc of starterAccounts) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO accounts (id, org_id, name, type, currency, balance_cents, initial_balance_cents, credit_limit_cents, include_in_net_worth, is_archived, icon, color, note, sort_order, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, 0, 0, 1, 0, ?, ?, '', ?, 1, ?, ?)`
      ).bind(generateId('acc'), orgId, acc.name, acc.type, baseCurrency, acc.icon, acc.color, acc.sort, now, now)
    );
  }

  // 3. Full 28 Expense + 10 Income iCost-grade categories
  DEFAULT_CATEGORIES.forEach((cat, idx) => {
    statements.push(
      env.DB.prepare(
        `INSERT INTO categories (id, org_id, type, name, icon, color, parent_id, sort_order, is_archived)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 0)`
      ).bind(generateId('cat'), orgId, cat.type, cat.name, cat.icon, cat.color, idx)
    );
  });

  // 4. Live multi-currency exchange rates toward base currency
  const liveSnapshot = await getLiveRatesForBase(env, baseCurrency).catch(() => null);
  for (const cur of CURRENCIES) {
    if (cur.code === baseCurrency) continue;
    const rate =
      liveSnapshot?.rates[cur.code] ?? getDefaultExchangeRate(cur.code, baseCurrency);
    statements.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO exchange_rates (org_id, from_currency, to_currency, rate, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(orgId, cur.code, baseCurrency, rate, liveSnapshot?.fetched_at || now)
    );
  }

  await env.DB.batch(statements);
  return { defaultLedgerId };
}

/**
 * Guarantees every user has their own independent Personal Bookkeeping Space (kind = 'personal').
 */
export async function ensurePersonalSpace(
  env: Env,
  user: { id: string; name: string }
): Promise<string> {
  const existing = await env.DB.prepare(
    `SELECT o.id FROM organizations o
     JOIN org_members m ON m.org_id = o.id
     WHERE m.user_id = ? AND o.kind = 'personal'
     LIMIT 1`
  )
    .bind(user.id)
    .first<{ id: string }>();

  if (existing) return existing.id;

  const orgId = generateId('per');
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO organizations (id, name, description, kind, base_currency, icon, color_habit, allow_member_view_assets, created_by, created_at, updated_at)
       VALUES (?, ?, '', 'personal', 'CNY', 'user', 'cn', 1, ?, ?, ?)`
    ).bind(orgId, '个人账本', user.id, now, now),
    env.DB.prepare(
      'INSERT INTO org_members (id, org_id, user_id, role, nickname, joined_at) VALUES (?, ?, ?, ?, NULL, ?)'
    ).bind(generateId('mem'), orgId, user.id, 'owner', now),
  ]);

  await bootstrapOrganization(env, { orgId, baseCurrency: 'CNY', kind: 'personal' });
  return orgId;
}

/**
 * Lists all spaces (Personal first, then Groups) with WeChat-style member avatar previews and ledger count.
 */
export async function listUserOrganizations(
  env: Env,
  userId: string
): Promise<Organization[]> {
  const orgRes = await env.DB.prepare(
    `SELECT o.*, m.role,
       (SELECT COUNT(*) FROM org_members om WHERE om.org_id = o.id) as member_count,
       (SELECT COUNT(*) FROM ledgers l WHERE l.org_id = o.id AND l.is_archived = 0) as ledger_count
     FROM organizations o
     JOIN org_members m ON m.org_id = o.id
     WHERE m.user_id = ?
     ORDER BY CASE WHEN o.kind = 'personal' THEN 0 ELSE 1 END, o.created_at ASC`
  )
    .bind(userId)
    .all<Organization>();

  const orgs = orgRes.results;
  if (orgs.length === 0) return [];

  const ids = orgs.map((o) => o.id);
  const placeholders = ids.map(() => '?').join(',');
  const membersRes = await env.DB.prepare(
    `SELECT om.org_id, om.user_id, COALESCE(NULLIF(om.nickname, ''), u.name) as name, u.avatar_color, u.avatar_url
     FROM org_members om
     JOIN users u ON u.id = om.user_id
     WHERE om.org_id IN (${placeholders})
     ORDER BY om.joined_at ASC`
  )
    .bind(...ids)
    .all<MemberPreview & { org_id: string }>();

  const previewMap = new Map<string, MemberPreview[]>();
  for (const row of membersRes.results) {
    const arr = previewMap.get(row.org_id) || [];
    if (arr.length < 4) {
      arr.push({
        user_id: row.user_id,
        name: row.name,
        avatar_color: row.avatar_color,
        avatar_url: row.avatar_url ?? null,
      });
    }
    previewMap.set(row.org_id, arr);
  }

  return orgs.map((o) => ({
    ...o,
    kind: o.kind === 'personal' ? 'personal' : 'group',
    member_previews: previewMap.get(o.id) || [],
  }));
}

/**
 * Non-destructively appends any missing iCost default preset categories into an organization.
 */
export async function syncPresetCategoriesForOrg(env: Env, orgId: string): Promise<number> {
  const existing = await env.DB.prepare('SELECT type, name, sort_order FROM categories WHERE org_id = ?')
    .bind(orgId)
    .all<{ type: string; name: string; sort_order: number }>();

  const existingKeys = new Set(existing.results.map((r) => `${r.type}:${r.name}`));
  let maxSort = existing.results.reduce((m, r) => Math.max(m, Number(r.sort_order || 0)), 0);

  const stmts: D1PreparedStatement[] = [];
  for (const cat of DEFAULT_CATEGORIES) {
    if (existingKeys.has(`${cat.type}:${cat.name}`)) continue;
    maxSort += 1;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO categories (id, org_id, type, name, icon, color, parent_id, sort_order, is_archived)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 0)`
      ).bind(generateId('cat'), orgId, cat.type, cat.name, cat.icon, cat.color, maxSort)
    );
  }

  if (stmts.length > 0) {
    await env.DB.batch(stmts);
  }
  return stmts.length;
}
