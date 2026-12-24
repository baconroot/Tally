import { Hono } from 'hono';
import type { Account } from '@shared/types';
import { createAccountSchema } from '@shared/validation';
import type { AppVariables, Env } from '../types';
import { hasRole, requireAuth, requireOrgRole } from '../lib/auth';
import { generateId } from '../lib/crypto';
import { broadcastOrgEvent, writeAuditLog } from '../lib/realtime';

const accountRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

accountRoutes.get('/orgs/:orgId/accounts', requireAuth, requireOrgRole('viewer'), async (c) => {
  const orgId = c.get('orgId')!;
  const orgRole = c.get('orgRole')!;
  const [org, res] = await Promise.all([
    c.env.DB.prepare('SELECT allow_member_view_assets FROM organizations WHERE id = ?')
      .bind(orgId)
      .first<{ allow_member_view_assets: number }>(),
    c.env.DB.prepare(
      'SELECT * FROM accounts WHERE org_id = ? ORDER BY is_archived ASC, sort_order ASC, created_at ASC'
    )
      .bind(orgId)
      .all<Account>(),
  ]);

  const hideBalances = !org?.allow_member_view_assets && !hasRole(orgRole, 'admin');
  const accounts = hideBalances
    ? res.results.map((a) => ({ ...a, balance_cents: 0 }))
    : res.results;

  return c.json({ accounts, hideBalances });
});

accountRoutes.post('/orgs/:orgId/accounts', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createAccountSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
  }

  const id = generateId('acc');
  const now = new Date().toISOString();
  const d = parsed.data;

  await c.env.DB.prepare(
    `INSERT INTO accounts (
      id, org_id, name, type, currency, balance_cents, initial_balance_cents,
      credit_limit_cents, include_in_net_worth, is_archived, icon, color, note,
      sort_order, version, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 10, 1, ?, ?)`
  )
    .bind(
      id,
      orgId,
      d.name,
      d.type,
      d.currency.toUpperCase(),
      d.balance_cents,
      d.balance_cents,
      d.credit_limit_cents,
      d.include_in_net_worth ? 1 : 0,
      d.icon,
      d.color,
      d.note,
      now,
      now
    )
    .run();

  await writeAuditLog(c.env, {
    orgId,
    actorUserId: user.id,
    action: 'create',
    entityType: 'account',
    entityId: id,
    summary: `新增账户：${d.name}`,
  });
  await broadcastOrgEvent(c.env, orgId, {
    type: 'account:changed',
    actorId: user.id,
    actorName: user.name,
    summary: `新增账户 ${d.name}`,
  });

  const account = await c.env.DB.prepare('SELECT * FROM accounts WHERE id = ?')
    .bind(id)
    .first<Account>();
  return c.json({ account }, 201);
});

accountRoutes.patch('/orgs/:orgId/accounts/:accountId', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const accountId = c.req.param('accountId');

  const existing = await c.env.DB.prepare('SELECT * FROM accounts WHERE id = ? AND org_id = ?')
    .bind(accountId, orgId)
    .first<Account>();
  if (!existing) return c.json({ error: '账户不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as Partial<Account> & {
    include_in_net_worth?: boolean | number;
    is_archived?: boolean | number;
  };
  const now = new Date().toISOString();

  await c.env.DB.prepare(
    `UPDATE accounts
     SET name = ?, type = ?, currency = ?, credit_limit_cents = ?, include_in_net_worth = ?,
         is_archived = ?, icon = ?, color = ?, note = ?, version = version + 1, updated_at = ?
     WHERE id = ? AND org_id = ?`
  )
    .bind(
      body.name?.trim() || existing.name,
      body.type ?? existing.type,
      body.currency ? body.currency.toUpperCase() : existing.currency,
      body.credit_limit_cents !== undefined ? Math.round(body.credit_limit_cents) : existing.credit_limit_cents,
      body.include_in_net_worth !== undefined
        ? body.include_in_net_worth
          ? 1
          : 0
        : existing.include_in_net_worth,
      body.is_archived !== undefined ? (body.is_archived ? 1 : 0) : existing.is_archived,
      body.icon ?? existing.icon,
      body.color ?? existing.color,
      body.note ?? existing.note,
      now,
      accountId,
      orgId
    )
    .run();

  await broadcastOrgEvent(c.env, orgId, {
    type: 'account:changed',
    actorId: user.id,
    actorName: user.name,
  });

  const account = await c.env.DB.prepare('SELECT * FROM accounts WHERE id = ?')
    .bind(accountId)
    .first<Account>();
  return c.json({ account });
});

// Calibrate account balance (with audit record)
accountRoutes.post(
  '/orgs/:orgId/accounts/:accountId/calibrate',
  requireAuth,
  requireOrgRole('admin'),
  async (c) => {
    const orgId = c.get('orgId')!;
    const user = c.get('user');
    const accountId = c.req.param('accountId')!;
    const body = (await c.req.json().catch(() => ({}))) as {
      target_balance_cents?: number;
      note?: string;
    };

    if (typeof body.target_balance_cents !== 'number' || !Number.isFinite(body.target_balance_cents)) {
      return c.json({ error: '请输入有效余额' }, 400);
    }

    const existing = await c.env.DB.prepare('SELECT * FROM accounts WHERE id = ? AND org_id = ?')
      .bind(accountId, orgId)
      .first<Account>();
    if (!existing) return c.json({ error: '账户不存在' }, 404);

    const target = Math.round(body.target_balance_cents);
    const now = new Date().toISOString();

    await c.env.DB.prepare(
      'UPDATE accounts SET balance_cents = ?, version = version + 1, updated_at = ? WHERE id = ? AND org_id = ?'
    )
      .bind(target, now, accountId, orgId)
      .run();

    await writeAuditLog(c.env, {
      orgId,
      actorUserId: user.id,
      action: 'adjust_balance',
      entityType: 'account',
      entityId: accountId,
      summary: `余额校准「${existing.name}」：${(existing.balance_cents / 100).toFixed(2)} → ${(target / 100).toFixed(2)}${body.note ? `（${body.note}）` : ''}`,
      before: { balance_cents: existing.balance_cents },
      after: { balance_cents: target },
    });

    await broadcastOrgEvent(c.env, orgId, {
      type: 'account:changed',
      actorId: user.id,
      actorName: user.name,
      summary: `校准了「${existing.name}」余额`,
    });

    const updated = await c.env.DB.prepare('SELECT * FROM accounts WHERE id = ?')
      .bind(accountId)
      .first<Account>();
    return c.json({ account: updated });
  }
);

export default accountRoutes;
