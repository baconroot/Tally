import { Hono } from 'hono';
import type { Category, Ledger, RecurringRule } from '@shared/types';
import { createCategorySchema, createLedgerSchema, createRecurringSchema } from '@shared/validation';
import type { AppVariables, Env } from '../types';
import { requireAuth, requireOrgRole } from '../lib/auth';
import { generateId } from '../lib/crypto';
import { broadcastOrgEvent, writeAuditLog } from '../lib/realtime';
import { runDueRecurringRules } from '../lib/recurring';

const ledgerRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

// --- Ledgers ---
ledgerRoutes.get('/orgs/:orgId/ledgers', requireAuth, requireOrgRole('viewer'), async (c) => {
  const orgId = c.get('orgId')!;
  const res = await c.env.DB.prepare(
    'SELECT * FROM ledgers WHERE org_id = ? ORDER BY is_archived ASC, sort_order ASC, created_at ASC'
  )
    .bind(orgId)
    .all<Ledger>();
  return c.json({ ledgers: res.results });
});

ledgerRoutes.post('/orgs/:orgId/ledgers', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createLedgerSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
  }

  const id = generateId('ldg');
  const now = new Date().toISOString();
  const { name, description, icon, color, currency, monthly_budget_cents } = parsed.data;

  await c.env.DB.prepare(
    `INSERT INTO ledgers (id, org_id, name, description, icon, color, currency, monthly_budget_cents, is_default, is_archived, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 10, ?)`
  )
    .bind(id, orgId, name, description, icon, color, currency ?? null, monthly_budget_cents, now)
    .run();

  await writeAuditLog(c.env, {
    orgId,
    actorUserId: user.id,
    action: 'create',
    entityType: 'ledger',
    entityId: id,
    summary: `创建账本：${name}`,
  });
  await broadcastOrgEvent(c.env, orgId, {
    type: 'ledger:changed',
    actorId: user.id,
    actorName: user.name,
  });

  const ledger = await c.env.DB.prepare('SELECT * FROM ledgers WHERE id = ?').bind(id).first<Ledger>();
  return c.json({ ledger }, 201);
});

ledgerRoutes.patch('/orgs/:orgId/ledgers/:ledgerId', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const ledgerId = c.req.param('ledgerId');
  const existing = await c.env.DB.prepare('SELECT * FROM ledgers WHERE id = ? AND org_id = ?')
    .bind(ledgerId, orgId)
    .first<Ledger>();
  if (!existing) return c.json({ error: '账本不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as Partial<Ledger> & {
    monthly_budget_cents?: number;
  };

  await c.env.DB.prepare(
    `UPDATE ledgers
     SET name = ?, description = ?, icon = ?, color = ?, currency = ?, monthly_budget_cents = ?, is_archived = ?
     WHERE id = ? AND org_id = ?`
  )
    .bind(
      body.name?.trim() || existing.name,
      body.description ?? existing.description,
      body.icon ?? existing.icon,
      body.color ?? existing.color,
      body.currency !== undefined ? body.currency : existing.currency,
      body.monthly_budget_cents !== undefined
        ? Math.max(0, Math.round(body.monthly_budget_cents))
        : existing.monthly_budget_cents,
      body.is_archived !== undefined ? (body.is_archived ? 1 : 0) : existing.is_archived,
      ledgerId,
      orgId
    )
    .run();

  await broadcastOrgEvent(c.env, orgId, {
    type: 'ledger:changed',
    actorId: user.id,
    actorName: user.name,
  });

  const updated = await c.env.DB.prepare('SELECT * FROM ledgers WHERE id = ?')
    .bind(ledgerId)
    .first<Ledger>();
  return c.json({ ledger: updated });
});

// --- Categories ---
ledgerRoutes.get('/orgs/:orgId/categories', requireAuth, requireOrgRole('viewer'), async (c) => {
  const orgId = c.get('orgId')!;
  const res = await c.env.DB.prepare(
    'SELECT * FROM categories WHERE org_id = ? ORDER BY is_archived ASC, sort_order ASC'
  )
    .bind(orgId)
    .all<Category>();
  return c.json({ categories: res.results });
});

ledgerRoutes.post('/orgs/:orgId/categories', requireAuth, requireOrgRole('member'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createCategorySchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
  }

  const id = generateId('cat');
  const countRes = await c.env.DB.prepare('SELECT COUNT(*) as cnt FROM categories WHERE org_id = ?')
    .bind(orgId)
    .first<{ cnt: number }>();

  await c.env.DB.prepare(
    `INSERT INTO categories (id, org_id, type, name, icon, color, parent_id, sort_order, is_archived)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`
  )
    .bind(
      id,
      orgId,
      parsed.data.type,
      parsed.data.name,
      parsed.data.icon,
      parsed.data.color,
      parsed.data.parent_id,
      Number(countRes?.cnt || 0)
    )
    .run();

  await broadcastOrgEvent(c.env, orgId, {
    type: 'category:changed',
    actorId: user.id,
    actorName: user.name,
  });

  const category = await c.env.DB.prepare('SELECT * FROM categories WHERE id = ?')
    .bind(id)
    .first<Category>();
  return c.json({ category }, 201);
});

ledgerRoutes.patch('/orgs/:orgId/categories/:categoryId', requireAuth, requireOrgRole('member'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const categoryId = c.req.param('categoryId');
  const existing = await c.env.DB.prepare('SELECT * FROM categories WHERE id = ? AND org_id = ?')
    .bind(categoryId, orgId)
    .first<Category>();
  if (!existing) return c.json({ error: '分类不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as Partial<Category>;
  await c.env.DB.prepare(
    'UPDATE categories SET name = ?, icon = ?, color = ?, is_archived = ? WHERE id = ? AND org_id = ?'
  )
    .bind(
      body.name?.trim() || existing.name,
      body.icon ?? existing.icon,
      body.color ?? existing.color,
      body.is_archived !== undefined ? (body.is_archived ? 1 : 0) : existing.is_archived,
      categoryId,
      orgId
    )
    .run();

  await broadcastOrgEvent(c.env, orgId, {
    type: 'category:changed',
    actorId: user.id,
    actorName: user.name,
  });

  const updated = await c.env.DB.prepare('SELECT * FROM categories WHERE id = ?')
    .bind(categoryId)
    .first<Category>();
  return c.json({ category: updated });
});

// --- Recurring Rules ---
ledgerRoutes.get('/orgs/:orgId/recurring', requireAuth, requireOrgRole('viewer'), async (c) => {
  const orgId = c.get('orgId')!;
  const res = await c.env.DB.prepare(
    'SELECT * FROM recurring_rules WHERE org_id = ? ORDER BY is_active DESC, next_run_date ASC'
  )
    .bind(orgId)
    .all<RecurringRule>();
  return c.json({ rules: res.results });
});

ledgerRoutes.post('/orgs/:orgId/recurring', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createRecurringSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
  }

  const id = generateId('rec');
  const now = new Date().toISOString();
  const d = parsed.data;

  await c.env.DB.prepare(
    `INSERT INTO recurring_rules (
      id, org_id, ledger_id, name, type, category_id, account_id,
      currency, amount_cents, exchange_rate, payer_user_id, funding_source,
      frequency, next_run_date, note, is_active, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  )
    .bind(
      id,
      orgId,
      d.ledger_id,
      d.name,
      d.type,
      d.category_id ?? null,
      d.account_id ?? null,
      d.currency,
      d.amount_cents,
      d.exchange_rate,
      d.payer_user_id ?? user.id,
      d.funding_source,
      d.frequency,
      d.next_run_date,
      d.note,
      user.id,
      now
    )
    .run();

  await broadcastOrgEvent(c.env, orgId, {
    type: 'recurring:changed',
    actorId: user.id,
    actorName: user.name,
  });

  const rule = await c.env.DB.prepare('SELECT * FROM recurring_rules WHERE id = ?')
    .bind(id)
    .first<RecurringRule>();
  return c.json({ rule }, 201);
});

ledgerRoutes.patch('/orgs/:orgId/recurring/:ruleId', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const ruleId = c.req.param('ruleId');
  const existing = await c.env.DB.prepare(
    'SELECT * FROM recurring_rules WHERE id = ? AND org_id = ?'
  )
    .bind(ruleId, orgId)
    .first<RecurringRule>();
  if (!existing) return c.json({ error: '规则不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as Partial<RecurringRule>;
  await c.env.DB.prepare(
    'UPDATE recurring_rules SET is_active = ?, next_run_date = ?, name = ? WHERE id = ? AND org_id = ?'
  )
    .bind(
      body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active,
      body.next_run_date ?? existing.next_run_date,
      body.name?.trim() || existing.name,
      ruleId,
      orgId
    )
    .run();

  await broadcastOrgEvent(c.env, orgId, {
    type: 'recurring:changed',
    actorId: user.id,
    actorName: user.name,
  });

  const rule = await c.env.DB.prepare('SELECT * FROM recurring_rules WHERE id = ?')
    .bind(ruleId)
    .first<RecurringRule>();
  return c.json({ rule });
});

ledgerRoutes.delete('/orgs/:orgId/recurring/:ruleId', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const ruleId = c.req.param('ruleId');
  await c.env.DB.prepare('DELETE FROM recurring_rules WHERE id = ? AND org_id = ?')
    .bind(ruleId, orgId)
    .run();
  await broadcastOrgEvent(c.env, orgId, {
    type: 'recurring:changed',
    actorId: user.id,
    actorName: user.name,
  });
  return c.json({ ok: true });
});

ledgerRoutes.post('/orgs/:orgId/recurring/run', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const generated = await runDueRecurringRules(c.env, orgId);
  return c.json({ generated });
});

export default ledgerRoutes;
