import { Hono } from 'hono';
import { CURRENCIES, getDefaultExchangeRate } from '@shared/currencies';
import type {
  Account,
  AuditLog,
  Category,
  ExchangeRateItem,
  Ledger,
  Organization,
  OrgInvite,
  OrgMember,
  OrgRole,
} from '@shared/types';
import {
  addFriendsToOrgSchema,
  createInviteSchema,
  createOrgSchema,
  updateOrgSchema,
} from '@shared/validation';
import type { AppVariables, Env } from '../types';
import {
  capRoleByApiKey,
  hasRole,
  isOrgAllowedForApiKey,
  requireAuth,
  requireOrgRole,
} from '../lib/auth';
import { amountInAccountCurrency, loadAccountsMap, loadOrgRateMap } from '../lib/balance';
import { generateId, generateToken } from '../lib/crypto';
import {
  bootstrapOrganization,
  listUserOrganizations,
  syncPresetCategoriesForOrg,
} from '../lib/orgBootstrap';
import {
  clearOrgCustomRateOverrides,
  getLiveRatesForBase,
  resolveOrgExchangeRates,
  setOrgCustomRateOverrides,
} from '../lib/rates';
import { broadcastOrgEvent, writeAuditLog } from '../lib/realtime';
import { getBlob, listBlobs, putBlob } from '../lib/storage';

const orgRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

// Public invite lookup (no auth needed to see org name before login/register)
orgRoutes.get('/invites/:token', async (c) => {
  const token = c.req.param('token');
  // Try KV edge cache first
  const kvKey = `invite:${token}`;
  const row = await c.env.DB.prepare(
    `SELECT i.*, o.name as org_name, o.icon as org_icon, o.base_currency,
       (SELECT COUNT(*) FROM org_members WHERE org_id = o.id) as member_count
     FROM org_invites i
     JOIN organizations o ON o.id = i.org_id
     WHERE i.token = ?`
  )
    .bind(token)
    .first<
      OrgInvite & {
        org_name: string;
        org_icon: string;
        base_currency: string;
        member_count: number;
      }
    >();

  if (!row) {
    return c.json({ error: '邀请链接无效' }, 404);
  }
  const expired = new Date(row.expires_at).getTime() <= Date.now();
  const exhausted = row.used_count >= row.max_uses;
  const valid = !row.revoked && !expired && !exhausted;

  // Keep KV fresh for edge inspection
  if (!valid) {
    c.env.APP_KV.delete(kvKey).catch(() => undefined);
  }

  return c.json({
    valid,
    reason: row.revoked ? '已撤销' : expired ? '已过期' : exhausted ? '次数已用完' : null,
    invite: {
      token: row.token,
      org_id: row.org_id,
      org_name: row.org_name,
      org_icon: row.org_icon,
      base_currency: row.base_currency,
      member_count: row.member_count,
      role: row.role,
      expires_at: row.expires_at,
    },
  });
});

// Accept invite (authenticated)
orgRoutes.post('/invites/:token/accept', requireAuth, async (c) => {
  const token = c.req.param('token');
  const user = c.get('user');

  const invite = await c.env.DB.prepare('SELECT * FROM org_invites WHERE token = ?')
    .bind(token)
    .first<OrgInvite>();

  if (!invite || invite.revoked) {
    return c.json({ error: '邀请链接已失效' }, 404);
  }
  if (new Date(invite.expires_at).getTime() <= Date.now()) {
    return c.json({ error: '邀请链接已过期' }, 410);
  }
  if (invite.used_count >= invite.max_uses) {
    return c.json({ error: '邀请链接已达使用上限' }, 410);
  }

  const existing = await c.env.DB.prepare(
    'SELECT id FROM org_members WHERE org_id = ? AND user_id = ?'
  )
    .bind(invite.org_id, user.id)
    .first();

  if (existing) {
    return c.json({ orgId: invite.org_id, alreadyMember: true });
  }

  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO org_members (id, org_id, user_id, role, nickname, joined_at) VALUES (?, ?, ?, ?, NULL, ?)'
    ).bind(generateId('mem'), invite.org_id, user.id, invite.role, now),
    c.env.DB.prepare('UPDATE org_invites SET used_count = used_count + 1 WHERE id = ?').bind(
      invite.id
    ),
  ]);

  await writeAuditLog(c.env, {
    orgId: invite.org_id,
    actorUserId: user.id,
    action: 'member_join',
    entityType: 'member',
    entityId: user.id,
    summary: `${user.name} 加入分组`,
  });
  await broadcastOrgEvent(c.env, invite.org_id, {
    type: 'member:changed',
    actorId: user.id,
    actorName: user.name,
    summary: `${user.name} 加入了分组`,
  });

  return c.json({ orgId: invite.org_id, joined: true });
});

// List organizations (Personal + Groups with member_previews & ledger_count)
orgRoutes.get('/orgs', requireAuth, async (c) => {
  const user = c.get('user');
  const apiKey = c.get('apiKey');
  const allOrgs = await listUserOrganizations(c.env, user.id);
  const organizations = apiKey
    ? allOrgs
        .filter((o) => isOrgAllowedForApiKey(o.id, apiKey))
        .map((o) => ({ ...o, role: o.role ? capRoleByApiKey(o.role, apiKey) : o.role }))
    : allOrgs;
  return c.json({ organizations });
});

// Create group organization (optionally pulling selected friends directly into the new group!)
orgRoutes.post('/orgs', requireAuth, async (c) => {
  const user = c.get('user');
  const apiKey = c.get('apiKey');
  if (apiKey && (apiKey.permission !== 'admin' || apiKey.allowedOrgIds !== null)) {
    return c.json({ error: '仅全局管理权限密钥可创建新分组' }, 403);
  }
  const body = await c.req.json().catch(() => null);
  const parsed = createOrgSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
  }

  const orgId = generateId('org');
  const now = new Date().toISOString();
  const { name, description, base_currency, icon, avatar_color, color_habit, member_user_ids } = parsed.data;
  const kind = parsed.data.kind === 'personal' ? 'personal' : 'group';

  const uniqueMemberIds = Array.from(new Set(member_user_ids.filter((id) => id !== user.id)));

  // Verify any directly added members are valid users
  let validMemberIds: string[] = [];
  if (uniqueMemberIds.length > 0 && kind === 'group') {
    const placeholders = uniqueMemberIds.map(() => '?').join(',');
    const found = await c.env.DB.prepare(`SELECT id FROM users WHERE id IN (${placeholders})`)
      .bind(...uniqueMemberIds)
      .all<{ id: string }>();
    validMemberIds = found.results.map((r) => r.id);
  }

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO organizations (id, name, description, kind, base_currency, icon, avatar_color, color_habit, allow_member_view_assets, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    ).bind(orgId, name, description, kind, base_currency, icon, avatar_color, color_habit, user.id, now, now),
    c.env.DB.prepare(
      'INSERT INTO org_members (id, org_id, user_id, role, nickname, joined_at) VALUES (?, ?, ?, ?, NULL, ?)'
    ).bind(generateId('mem'), orgId, user.id, 'owner', now),
  ];

  for (const uid of validMemberIds) {
    stmts.push(
      c.env.DB.prepare(
        'INSERT OR IGNORE INTO org_members (id, org_id, user_id, role, nickname, joined_at) VALUES (?, ?, ?, ?, NULL, ?)'
      ).bind(generateId('mem'), orgId, uid, 'member', now)
    );
  }

  await c.env.DB.batch(stmts);
  await bootstrapOrganization(c.env, { orgId, baseCurrency: base_currency, kind });

  await writeAuditLog(c.env, {
    orgId,
    actorUserId: user.id,
    action: 'create',
    entityType: 'organization',
    entityId: orgId,
    summary:
      validMemberIds.length > 0
        ? `创建分组「${name}」，并拉入 ${validMemberIds.length} 位好友`
        : `创建分组「${name}」`,
  });

  const allOrgs = await listUserOrganizations(c.env, user.id);
  const created = allOrgs.find((o) => o.id === orgId);

  return c.json({ organization: created }, 201);
});

// Single-request organization bootstrap payload
orgRoutes.get('/orgs/:orgId/bootstrap', requireAuth, requireOrgRole('viewer'), async (c) => {
  const orgId = c.get('orgId')!;
  const orgRole = c.get('orgRole')!;

  const [org, membersRes, ledgersRes, accountsRes, categoriesRes, ratesRes, pendingRes, tagsRes, templatesRes] =
    await Promise.all([
      c.env.DB.prepare('SELECT * FROM organizations WHERE id = ?')
        .bind(orgId)
        .first<Organization>(),
      c.env.DB.prepare(
        `SELECT m.id, m.org_id, m.user_id, m.role, m.nickname, m.joined_at, u.name, u.email, u.avatar_color, u.avatar_url
         FROM org_members m JOIN users u ON u.id = m.user_id
         WHERE m.org_id = ? ORDER BY m.joined_at ASC`
      )
        .bind(orgId)
        .all<OrgMember>(),
      c.env.DB.prepare(
        'SELECT * FROM ledgers WHERE org_id = ? ORDER BY is_archived ASC, sort_order ASC, created_at ASC'
      )
        .bind(orgId)
        .all<Ledger>(),
      c.env.DB.prepare(
        'SELECT * FROM accounts WHERE org_id = ? ORDER BY is_archived ASC, sort_order ASC, created_at ASC'
      )
        .bind(orgId)
        .all<Account>(),
      c.env.DB.prepare(
        'SELECT * FROM categories WHERE org_id = ? ORDER BY is_archived ASC, sort_order ASC'
      )
        .bind(orgId)
        .all<Category>(),
      c.env.DB.prepare('SELECT * FROM exchange_rates WHERE org_id = ?')
        .bind(orgId)
        .all<ExchangeRateItem>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) as cnt FROM transactions
         WHERE org_id = ? AND is_deleted = 0 AND reimbursement_status = 'pending'`
      )
        .bind(orgId)
        .first<{ cnt: number }>(),
      c.env.DB.prepare('SELECT * FROM org_tags WHERE org_id = ? ORDER BY created_at ASC')
        .bind(orgId)
        .all<{ id: string; org_id: string; name: string; color: string; created_at: string }>()
        .catch(() => ({ results: [] })),
      c.env.DB.prepare('SELECT * FROM tx_templates WHERE org_id = ? ORDER BY created_at DESC')
        .bind(orgId)
        .all<{
          id: string;
          org_id: string;
          ledger_id: string | null;
          name: string;
          type: 'expense' | 'income';
          category_id: string | null;
          account_id: string | null;
          currency: string;
          amount_cents: number;
          funding_source: string;
          note: string;
          created_by: string;
          created_at: string;
        }>()
        .catch(() => ({ results: [] })),
    ]);

  if (!org) return c.json({ error: '分组不存在' }, 404);

  // Seamlessly ensure legacy spaces created before full preset expansion have complete categories
  let finalCategories = categoriesRes.results;
  if (finalCategories.length < 18) {
    const added = await syncPresetCategoriesForOrg(c.env, orgId);
    if (added > 0) {
      const refreshed = await c.env.DB.prepare(
        'SELECT * FROM categories WHERE org_id = ? ORDER BY is_archived ASC, sort_order ASC'
      )
        .bind(orgId)
        .all<Category>();
      finalCategories = refreshed.results;
    }
  }

  const hideBalances = !org.allow_member_view_assets && !hasRole(orgRole, 'admin');
  const accounts = hideBalances
    ? accountsRes.results.map((a) => ({ ...a, balance_cents: 0 }))
    : accountsRes.results;

  const { exchangeRates, ratesMeta } = await resolveOrgExchangeRates(
    c.env,
    orgId,
    org.base_currency,
    ratesRes.results
  );

  return c.json({
    organization: {
      ...org,
      kind: org.kind === 'personal' ? 'personal' : 'group',
      role: orgRole,
      member_count: membersRes.results.length,
      member_previews: membersRes.results.slice(0, 4).map((m) => ({
        user_id: m.user_id,
        name: m.nickname || m.name,
        avatar_color: m.avatar_color,
        avatar_url: m.avatar_url ?? null,
      })),
    },
    members: membersRes.results,
    ledgers: ledgersRes.results,
    accounts,
    hideBalances,
    categories: finalCategories,
    exchangeRates,
    ratesMeta,
    pendingReimbursementCount: Number(pendingRes?.cnt || 0),
    tags: tagsRes.results,
    templates: templatesRes.results,
  });
});

// Update organization
orgRoutes.patch('/orgs/:orgId', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = updateOrgSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
  }

  const prev = await c.env.DB.prepare('SELECT * FROM organizations WHERE id = ?')
    .bind(orgId)
    .first<Organization>();
  if (!prev) return c.json({ error: '分组不存在' }, 404);

  const nextName = parsed.data.name ?? prev.name;
  const nextDesc = parsed.data.description ?? prev.description;
  const nextCurrency = parsed.data.base_currency ?? prev.base_currency;
  const nextIcon = parsed.data.icon ?? prev.icon;
  const nextAvatarColor = parsed.data.avatar_color ?? prev.avatar_color ?? '#007DFF';
  let nextAvatarUrl: string | null = prev.avatar_url ?? null;
  if (parsed.data.avatar_url === null) {
    nextAvatarUrl = null;
  } else if (
    typeof parsed.data.avatar_url === 'string' &&
    (parsed.data.avatar_url.startsWith(`/api/avatars/avatars/orgs/${orgId}/`) ||
      parsed.data.avatar_url.startsWith(`/api/avatars/orgs/${orgId}/`))
  ) {
    nextAvatarUrl = parsed.data.avatar_url;
  }
  const nextHabit = parsed.data.color_habit ?? prev.color_habit;
  const nextAllowAssets =
    parsed.data.allow_member_view_assets !== undefined
      ? parsed.data.allow_member_view_assets
        ? 1
        : 0
      : prev.allow_member_view_assets;
  const now = new Date().toISOString();

  await c.env.DB.prepare(
    `UPDATE organizations
     SET name = ?, description = ?, base_currency = ?, icon = ?, avatar_color = ?, avatar_url = ?, color_habit = ?, allow_member_view_assets = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(
      nextName,
      nextDesc,
      nextCurrency,
      nextIcon,
      nextAvatarColor,
      nextAvatarUrl,
      nextHabit,
      nextAllowAssets,
      now,
      orgId
    )
    .run();

  // If base currency changed, sync real-time exchange rates to the new base currency
  if (nextCurrency !== prev.base_currency) {
    await clearOrgCustomRateOverrides(c.env, orgId, prev.base_currency);
    await clearOrgCustomRateOverrides(c.env, orgId, nextCurrency);
    const live = await getLiveRatesForBase(c.env, nextCurrency).catch(() => null);
    const rateStmts = CURRENCIES.filter((cur) => cur.code !== nextCurrency).map((cur) =>
      c.env.DB.prepare(
        `INSERT OR REPLACE INTO exchange_rates (org_id, from_currency, to_currency, rate, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(
        orgId,
        cur.code,
        nextCurrency,
        live?.rates[cur.code] ?? getDefaultExchangeRate(cur.code, nextCurrency),
        live?.fetched_at || now
      )
    );
    if (rateStmts.length > 0) await c.env.DB.batch(rateStmts);
  }

  await writeAuditLog(c.env, {
    orgId,
    actorUserId: user.id,
    action: 'update',
    entityType: 'organization',
    entityId: orgId,
    summary: `更新分组设置：${nextName}`,
  });
  await broadcastOrgEvent(c.env, orgId, {
    type: 'org:changed',
    actorId: user.id,
    actorName: user.name,
    summary: `更新了分组设置`,
  });

  const updated = await c.env.DB.prepare('SELECT * FROM organizations WHERE id = ?')
    .bind(orgId)
    .first<Organization>();
  return c.json({ organization: updated });
});

// Delete organization (creator/owner only; personal space cannot be deleted)
orgRoutes.delete('/orgs/:orgId', requireAuth, requireOrgRole('owner'), async (c) => {
  const orgId = c.get('orgId')!;
  const actor = c.get('user');
  const org = await c.env.DB.prepare('SELECT id, name, kind FROM organizations WHERE id = ?')
    .bind(orgId)
    .first<{ id: string; name: string; kind?: string }>();
  if (!org) return c.json({ error: '分组不存在' }, 404);
  if (org.kind === 'personal') {
    return c.json({ error: '个人账本不可删除' }, 400);
  }

  const invitesRes = await c.env.DB.prepare('SELECT token FROM org_invites WHERE org_id = ?')
    .bind(orgId)
    .all<{ token: string }>();

  // Notify connected members before deleting so their UI smoothly exits the deleted group
  await broadcastOrgEvent(c.env, orgId, {
    type: 'org:deleted',
    actorId: actor.id,
    actorName: actor.name,
    summary: `分组「${org.name}」已被创建者删除`,
  });

  // Delete child rows in FK-safe order (transactions.ledger_id references ledgers without ON DELETE CASCADE)
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM transaction_splits WHERE org_id = ?').bind(orgId),
    c.env.DB.prepare('DELETE FROM transactions WHERE org_id = ?').bind(orgId),
    c.env.DB.prepare('DELETE FROM recurring_rules WHERE org_id = ?').bind(orgId),
    c.env.DB.prepare('DELETE FROM tx_templates WHERE org_id = ?').bind(orgId),
    c.env.DB.prepare('DELETE FROM org_tags WHERE org_id = ?').bind(orgId),
    c.env.DB.prepare('DELETE FROM exchange_rates WHERE org_id = ?').bind(orgId),
    c.env.DB.prepare('DELETE FROM audit_logs WHERE org_id = ?').bind(orgId),
    c.env.DB.prepare('DELETE FROM org_invites WHERE org_id = ?').bind(orgId),
    c.env.DB.prepare('DELETE FROM categories WHERE org_id = ?').bind(orgId),
    c.env.DB.prepare('DELETE FROM accounts WHERE org_id = ?').bind(orgId),
    c.env.DB.prepare('DELETE FROM ledgers WHERE org_id = ?').bind(orgId),
    c.env.DB.prepare('DELETE FROM org_members WHERE org_id = ?').bind(orgId),
    c.env.DB.prepare('DELETE FROM organizations WHERE id = ?').bind(orgId),
  ]);

  // Clean up KV caches
  await Promise.all([
    c.env.APP_KV.delete(`rates:${orgId}`).catch(() => undefined),
    clearOrgCustomRateOverrides(c.env, orgId),
    ...invitesRes.results.map((inv) =>
      c.env.APP_KV.delete(`invite:${inv.token}`).catch(() => undefined)
    ),
  ]);

  return c.json({ ok: true });
});

// Self-leave a multi-user group (any non-owner member)
orgRoutes.post('/orgs/:orgId/leave', requireAuth, requireOrgRole('viewer'), async (c) => {
  const orgId = c.get('orgId')!;
  const actor = c.get('user');
  const org = await c.env.DB.prepare('SELECT id, name, kind FROM organizations WHERE id = ?')
    .bind(orgId)
    .first<{ id: string; name: string; kind?: string }>();
  if (!org) return c.json({ error: '分组不存在' }, 404);
  if (org.kind === 'personal') {
    return c.json({ error: '个人账本不可退出' }, 400);
  }

  const membership = await c.env.DB.prepare(
    'SELECT id, role FROM org_members WHERE org_id = ? AND user_id = ?'
  )
    .bind(orgId, actor.id)
    .first<{ id: string; role: OrgRole }>();
  if (!membership) return c.json({ error: '你不在该分组中' }, 404);
  if (membership.role === 'owner') {
    return c.json({ error: '创建者不可直接退出，请先转让所有权或删除分组' }, 400);
  }

  await c.env.DB.prepare('DELETE FROM org_members WHERE id = ?').bind(membership.id).run();

  await writeAuditLog(c.env, {
    orgId,
    actorUserId: actor.id,
    action: 'member_leave',
    entityType: 'member',
    entityId: actor.id,
    summary: `${actor.name} 退出了分组`,
  });
  await broadcastOrgEvent(c.env, orgId, {
    type: 'member:changed',
    actorId: actor.id,
    actorName: actor.name,
    summary: `${actor.name} 退出了分组`,
  });

  return c.json({ ok: true });
});

// List all members of an organization (lightweight endpoint for Group Members modal)
orgRoutes.get('/orgs/:orgId/members', requireAuth, requireOrgRole('viewer'), async (c) => {
  const orgId = c.get('orgId')!;
  const orgRole = c.get('orgRole')!;
  const [org, membersRes] = await Promise.all([
    c.env.DB.prepare('SELECT id, name, kind FROM organizations WHERE id = ?')
      .bind(orgId)
      .first<{ id: string; name: string; kind?: string }>(),
    c.env.DB.prepare(
      `SELECT m.id, m.org_id, m.user_id, m.role, m.nickname, m.joined_at, u.name, u.email, u.avatar_color, u.avatar_url
       FROM org_members m JOIN users u ON u.id = m.user_id
       WHERE m.org_id = ?
       ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'member' THEN 2 ELSE 3 END, m.joined_at ASC`
    )
      .bind(orgId)
      .all<OrgMember>(),
  ]);
  if (!org) return c.json({ error: '分组不存在' }, 404);
  return c.json({
    members: membersRes.results,
    role: orgRole,
    kind: org.kind === 'personal' ? 'personal' : 'group',
  });
});

// Update member role / nickname
orgRoutes.patch('/orgs/:orgId/members/:memberUserId', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const actorRole = c.get('orgRole')!;
  const actor = c.get('user');
  const targetUserId = c.req.param('memberUserId')!;
  const body = (await c.req.json().catch(() => ({}))) as { role?: OrgRole; nickname?: string };

  const target = await c.env.DB.prepare(
    'SELECT * FROM org_members WHERE org_id = ? AND user_id = ?'
  )
    .bind(orgId, targetUserId)
    .first<{ id: string; role: OrgRole }>();
  if (!target) return c.json({ error: '成员不存在' }, 404);

  if (target.role === 'owner' && body.role && body.role !== 'owner') {
    return c.json({ error: '无法直接降级分组所有者' }, 400);
  }
  if (body.role === 'owner' && actorRole !== 'owner') {
    return c.json({ error: '仅所有者可转让所有权' }, 403);
  }

  if (body.role && ['owner', 'admin', 'member', 'viewer'].includes(body.role)) {
    await c.env.DB.prepare('UPDATE org_members SET role = ? WHERE id = ?')
      .bind(body.role, target.id)
      .run();
    if (body.role === 'owner' && targetUserId !== actor.id) {
      await c.env.DB.prepare(
        'UPDATE org_members SET role = ? WHERE org_id = ? AND user_id = ?'
      )
        .bind('admin', orgId, actor.id)
        .run();
    }
  }
  if (body.nickname !== undefined) {
    await c.env.DB.prepare('UPDATE org_members SET nickname = ? WHERE id = ?')
      .bind(body.nickname.trim() || null, target.id)
      .run();
  }

  await writeAuditLog(c.env, {
    orgId,
    actorUserId: actor.id,
    action: 'role_change',
    entityType: 'member',
    entityId: targetUserId,
    summary: `更新成员权限/备注`,
  });
  await broadcastOrgEvent(c.env, orgId, {
    type: 'member:changed',
    actorId: actor.id,
    actorName: actor.name,
  });

  return c.json({ ok: true });
});

// Remove member or self-leave
orgRoutes.delete('/orgs/:orgId/members/:memberUserId', requireAuth, requireOrgRole('viewer'), async (c) => {
  const orgId = c.get('orgId')!;
  const actor = c.get('user');
  const actorRole = c.get('orgRole')!;
  const targetUserId = c.req.param('memberUserId')!;

  if (targetUserId !== actor.id && !hasRole(actorRole, 'admin')) {
    return c.json({ error: '无权移除其他成员' }, 403);
  }

  const org = await c.env.DB.prepare('SELECT kind FROM organizations WHERE id = ?')
    .bind(orgId)
    .first<{ kind?: string }>();
  if (org?.kind === 'personal') {
    return c.json({ error: '个人账本不可移除或退出' }, 400);
  }

  const target = await c.env.DB.prepare(
    `SELECT m.id, m.role, u.name FROM org_members m
     JOIN users u ON u.id = m.user_id
     WHERE m.org_id = ? AND m.user_id = ?`
  )
    .bind(orgId, targetUserId)
    .first<{ id: string; role: OrgRole; name: string }>();
  if (!target) return c.json({ error: '成员不存在' }, 404);
  if (target.role === 'owner') {
    return c.json({ error: '创建者不可直接退出，请先转让所有权或删除分组' }, 400);
  }
  if (targetUserId !== actor.id && actorRole !== 'owner' && target.role === 'admin') {
    return c.json({ error: '仅分组创建者可移出管理员' }, 403);
  }

  await c.env.DB.prepare('DELETE FROM org_members WHERE id = ?').bind(target.id).run();
  const isSelf = targetUserId === actor.id;
  await writeAuditLog(c.env, {
    orgId,
    actorUserId: actor.id,
    action: isSelf ? 'member_leave' : 'member_remove',
    entityType: 'member',
    entityId: targetUserId,
    summary: isSelf ? `${actor.name} 退出了分组` : `${actor.name} 移除了成员 ${target.name}`,
  });
  await broadcastOrgEvent(c.env, orgId, {
    type: 'member:changed',
    actorId: actor.id,
    actorName: actor.name,
    summary: isSelf ? `${actor.name} 退出了分组` : `${target.name} 已被移出分组`,
  });

  return c.json({ ok: true });
});

// Invites list / create / revoke (KV + D1)
orgRoutes.get('/orgs/:orgId/invites', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const res = await c.env.DB.prepare(
    'SELECT * FROM org_invites WHERE org_id = ? AND revoked = 0 ORDER BY created_at DESC LIMIT 20'
  )
    .bind(orgId)
    .all<OrgInvite>();
  return c.json({ invites: res.results });
});

orgRoutes.post('/orgs/:orgId/invites', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const body = await c.req.json().catch(() => ({}));
  const parsed = createInviteSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
  }

  const id = generateId('inv');
  const token = generateToken(16);
  const now = new Date();
  const ttlSeconds = parsed.data.expires_in_hours * 3600;
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();

  await c.env.DB.prepare(
    `INSERT INTO org_invites (id, org_id, token, role, created_by, max_uses, used_count, expires_at, revoked, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, 0, ?)`
  )
    .bind(id, orgId, token, parsed.data.role, user.id, parsed.data.max_uses, expiresAt, now.toISOString())
    .run();

  // Mirror in Cloudflare KV with native TTL
  await c.env.APP_KV.put(
    `invite:${token}`,
    JSON.stringify({ id, orgId, role: parsed.data.role, expiresAt }),
    { expirationTtl: Math.max(60, ttlSeconds) }
  ).catch(() => undefined);

  const invite = await c.env.DB.prepare('SELECT * FROM org_invites WHERE id = ?')
    .bind(id)
    .first<OrgInvite>();
  return c.json({ invite }, 201);
});

orgRoutes.delete('/orgs/:orgId/invites/:inviteId', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const inviteId = c.req.param('inviteId');
  const existing = await c.env.DB.prepare(
    'SELECT token FROM org_invites WHERE id = ? AND org_id = ?'
  )
    .bind(inviteId, orgId)
    .first<{ token: string }>();

  if (existing) {
    await c.env.DB.prepare('UPDATE org_invites SET revoked = 1 WHERE id = ?').bind(inviteId).run();
    await c.env.APP_KV.delete(`invite:${existing.token}`).catch(() => undefined);
  }
  return c.json({ ok: true });
});

// Live market exchange rates endpoint (15-min KV cache, optional force refresh)
orgRoutes.get('/rates/live', requireAuth, async (c) => {
  const base = (c.req.query('base') || 'CNY').trim().toUpperCase();
  const refresh = c.req.query('refresh') === '1' || c.req.query('refresh') === 'true';
  const snapshot = await getLiveRatesForBase(c.env, base, { forceRefresh: refresh });
  return c.json(snapshot);
});

// Sync organization exchange rates to live real-time market rates (clears manual overrides)
orgRoutes.post('/orgs/:orgId/rates/sync', requireAuth, requireOrgRole('member'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const org = await c.env.DB.prepare('SELECT base_currency FROM organizations WHERE id = ?')
    .bind(orgId)
    .first<{ base_currency: string }>();
  if (!org) return c.json({ error: '分组不存在' }, 404);

  await clearOrgCustomRateOverrides(c.env, orgId, org.base_currency);
  const { exchangeRates, ratesMeta } = await resolveOrgExchangeRates(
    c.env,
    orgId,
    org.base_currency,
    [],
    { forceRefresh: true, persistToDb: true }
  );

  await c.env.APP_KV.put(`rates:${orgId}`, JSON.stringify(exchangeRates), {
    expirationTtl: 900,
  }).catch(() => undefined);

  await broadcastOrgEvent(c.env, orgId, {
    type: 'rates:changed',
    actorId: user.id,
    actorName: user.name,
  });

  return c.json({ exchangeRates, ratesMeta });
});

// Exchange rates manual custom override update (D1 + KV)
orgRoutes.put('/orgs/:orgId/rates', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const body = (await c.req.json().catch(() => ({}))) as {
    rates?: Array<{ from_currency: string; rate: number }>;
  };

  if (!Array.isArray(body.rates) || body.rates.length === 0) {
    return c.json({ error: '请提供汇率列表' }, 400);
  }

  const org = await c.env.DB.prepare('SELECT base_currency FROM organizations WHERE id = ?')
    .bind(orgId)
    .first<{ base_currency: string }>();
  if (!org) return c.json({ error: '分组不存在' }, 404);

  const live = await getLiveRatesForBase(c.env, org.base_currency);
  const now = new Date().toISOString();
  const customOverrides: Record<string, { rate: number; updated_at: string }> = {};

  const validRates = body.rates.filter(
    (r) => r.from_currency && r.from_currency.toUpperCase() !== org.base_currency && r.rate > 0
  );

  const stmts = validRates.map((r) => {
    const code = r.from_currency.toUpperCase();
    const numRate = Number(r.rate);
    const liveRate = live.rates[code];
    // Only pin as custom override when admin actually changed it from the live market rate
    if (!liveRate || Math.abs(numRate - liveRate) > 1e-5) {
      customOverrides[code] = { rate: numRate, updated_at: now };
    }
    return c.env.DB.prepare(
      `INSERT OR REPLACE INTO exchange_rates (org_id, from_currency, to_currency, rate, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(orgId, code, org.base_currency, numRate, now);
  });

  if (stmts.length > 0) {
    await c.env.DB.batch(stmts);
  }

  await setOrgCustomRateOverrides(c.env, orgId, org.base_currency, customOverrides);

  const updated = await c.env.DB.prepare('SELECT * FROM exchange_rates WHERE org_id = ?')
    .bind(orgId)
    .all<ExchangeRateItem>();

  const { exchangeRates, ratesMeta } = await resolveOrgExchangeRates(
    c.env,
    orgId,
    org.base_currency,
    updated.results
  );

  await c.env.APP_KV.put(`rates:${orgId}`, JSON.stringify(exchangeRates), {
    expirationTtl: 900,
  }).catch(() => undefined);

  await broadcastOrgEvent(c.env, orgId, {
    type: 'rates:changed',
    actorId: user.id,
    actorName: user.name,
  });

  return c.json({ exchangeRates, ratesMeta });
});

// Audit logs
orgRoutes.get('/orgs/:orgId/audit-logs', requireAuth, requireOrgRole('viewer'), async (c) => {
  const orgId = c.get('orgId')!;
  const limit = Math.min(100, Number(c.req.query('limit') || 50));
  const res = await c.env.DB.prepare(
    `SELECT a.*, u.name as actor_name, u.avatar_color as actor_avatar_color
     FROM audit_logs a
     LEFT JOIN users u ON u.id = a.actor_user_id
     WHERE a.org_id = ?
     ORDER BY a.created_at DESC
     LIMIT ?`
  )
    .bind(orgId, limit)
    .all<AuditLog>();
  return c.json({ logs: res.results });
});

// Cloud Snapshot Backups (R2 or KV fallback)
orgRoutes.get('/orgs/:orgId/backups', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const prefix = `backups/${orgId}/`;
  const listed = await listBlobs(c.env, prefix, 30);
  const backups = listed.map((obj) => ({
    key: obj.key,
    name: obj.key.slice(prefix.length),
    size: obj.size,
    uploaded: obj.uploaded,
  }));
  return c.json({ backups });
});

orgRoutes.post('/orgs/:orgId/backups', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');

  const [org, members, ledgers, accounts, categories, transactions, splits, rates] =
    await Promise.all([
      c.env.DB.prepare('SELECT * FROM organizations WHERE id = ?').bind(orgId).first(),
      c.env.DB.prepare('SELECT * FROM org_members WHERE org_id = ?').bind(orgId).all(),
      c.env.DB.prepare('SELECT * FROM ledgers WHERE org_id = ?').bind(orgId).all(),
      c.env.DB.prepare('SELECT * FROM accounts WHERE org_id = ?').bind(orgId).all(),
      c.env.DB.prepare('SELECT * FROM categories WHERE org_id = ?').bind(orgId).all(),
      c.env.DB.prepare('SELECT * FROM transactions WHERE org_id = ?').bind(orgId).all(),
      c.env.DB.prepare('SELECT * FROM transaction_splits WHERE org_id = ?').bind(orgId).all(),
      c.env.DB.prepare('SELECT * FROM exchange_rates WHERE org_id = ?').bind(orgId).all(),
    ]);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `backup-${stamp}.json`;
  const key = `backups/${orgId}/${name}`;
  const payload = JSON.stringify(
    {
      exported_at: new Date().toISOString(),
      exported_by: user.email,
      organization: org,
      members: members.results,
      ledgers: ledgers.results,
      accounts: accounts.results,
      categories: categories.results,
      transactions: transactions.results,
      transaction_splits: splits.results,
      exchange_rates: rates.results,
    },
    null,
    2
  );

  await putBlob(c.env, key, payload, {
    contentType: 'application/json; charset=utf-8',
  });

  await writeAuditLog(c.env, {
    orgId,
    actorUserId: user.id,
    action: 'backup',
    entityType: 'organization',
    entityId: orgId,
    summary: `生成云端快照备份 ${name}`,
  });

  return c.json({ backup: { key, name, size: payload.length, uploaded: new Date().toISOString() } }, 201);
});

orgRoutes.get('/orgs/:orgId/backups/:name', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const name = c.req.param('name');
  if (!name || name.includes('..') || name.includes('/')) {
    return c.json({ error: '文件名无效' }, 400);
  }
  const obj = await getBlob(c.env, `backups/${orgId}/${name}`);
  if (!obj) return c.json({ error: '备份不存在' }, 404);
  return new Response(obj.body, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
    },
  });
});

// Add friends directly into an existing group organization (WeChat-style "拉好友进群")
orgRoutes.post('/orgs/:orgId/members/add-friends', requireAuth, requireOrgRole('admin'), async (c) => {
  const orgId = c.get('orgId')!;
  const actor = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = addFriendsToOrgSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
  }

  const org = await c.env.DB.prepare('SELECT kind FROM organizations WHERE id = ?')
    .bind(orgId)
    .first<{ kind?: string }>();
  if (org?.kind === 'personal') {
    return c.json({ error: '个人账本不支持拉入成员，请新建多人账本分组' }, 400);
  }

  const now = new Date().toISOString();
  const stmts = parsed.data.user_ids.map((uid) =>
    c.env.DB.prepare(
      'INSERT OR IGNORE INTO org_members (id, org_id, user_id, role, nickname, joined_at) VALUES (?, ?, ?, ?, NULL, ?)'
    ).bind(generateId('mem'), orgId, uid, parsed.data.role, now)
  );
  if (stmts.length > 0) await c.env.DB.batch(stmts);

  await writeAuditLog(c.env, {
    orgId,
    actorUserId: actor.id,
    action: 'member_add',
    entityType: 'member',
    entityId: orgId,
    summary: `邀请了 ${parsed.data.user_ids.length} 位好友加入分组`,
  });
  await broadcastOrgEvent(c.env, orgId, {
    type: 'member:changed',
    actorId: actor.id,
    actorName: actor.name,
    summary: `${actor.name} 拉入了新成员`,
  });

  return c.json({ ok: true, added: parsed.data.user_ids.length });
});

// Sync full iCost preset categories non-destructively
orgRoutes.post('/orgs/:orgId/categories/sync-presets', requireAuth, requireOrgRole('member'), async (c) => {
  const orgId = c.get('orgId')!;
  const actor = c.get('user');
  const added = await syncPresetCategoriesForOrg(c.env, orgId);
  if (added > 0) {
    await broadcastOrgEvent(c.env, orgId, {
      type: 'category:changed',
      actorId: actor.id,
      actorName: actor.name,
    });
  }
  return c.json({ ok: true, added });
});

// Organization Tags CRUD (closed-loop Tag Management)
orgRoutes.get('/orgs/:orgId/tags', requireAuth, requireOrgRole('viewer'), async (c) => {
  const orgId = c.get('orgId')!;
  const res = await c.env.DB.prepare('SELECT * FROM org_tags WHERE org_id = ? ORDER BY created_at ASC')
    .bind(orgId)
    .all();
  return c.json({ tags: res.results });
});

orgRoutes.post('/orgs/:orgId/tags', requireAuth, requireOrgRole('member'), async (c) => {
  const orgId = c.get('orgId')!;
  const body = (await c.req.json().catch(() => ({}))) as { name?: string; color?: string };
  const name = (body.name || '').trim().slice(0, 20);
  if (!name) return c.json({ error: '请输入标签名称' }, 400);
  const color = body.color && /^#[0-9a-fA-F]{6}$/.test(body.color) ? body.color : '#007DFF';
  const id = generateId('tag');
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    'INSERT OR IGNORE INTO org_tags (id, org_id, name, color, created_at) VALUES (?, ?, ?, ?, ?)'
  )
    .bind(id, orgId, name, color, now)
    .run();
  return c.json({ tag: { id, org_id: orgId, name, color, created_at: now } }, 201);
});

orgRoutes.delete('/orgs/:orgId/tags/:tagId', requireAuth, requireOrgRole('member'), async (c) => {
  const orgId = c.get('orgId')!;
  const tagId = c.req.param('tagId');
  await c.env.DB.prepare('DELETE FROM org_tags WHERE id = ? AND org_id = ?')
    .bind(tagId, orgId)
    .run();
  return c.json({ ok: true });
});

// Quick-record Templates CRUD (closed-loop Template Management)
orgRoutes.get('/orgs/:orgId/templates', requireAuth, requireOrgRole('viewer'), async (c) => {
  const orgId = c.get('orgId')!;
  const res = await c.env.DB.prepare('SELECT * FROM tx_templates WHERE org_id = ? ORDER BY created_at DESC')
    .bind(orgId)
    .all();
  return c.json({ templates: res.results });
});

orgRoutes.post('/orgs/:orgId/templates', requireAuth, requireOrgRole('member'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    type?: 'expense' | 'income';
    ledger_id?: string | null;
    category_id?: string | null;
    account_id?: string | null;
    currency?: string;
    amount_cents?: number;
    funding_source?: string;
    note?: string;
  };
  const name = (body.name || '').trim().slice(0, 40);
  if (!name) return c.json({ error: '请输入模板名称' }, 400);
  const id = generateId('tpl');
  const now = new Date().toISOString();
  const type = body.type === 'income' ? 'income' : 'expense';
  const amountCents = Math.max(0, Math.round(Number(body.amount_cents || 0)));
  const currency = (body.currency || 'CNY').toUpperCase();
  const funding = body.funding_source || 'org_account';
  const note = (body.note || '').trim().slice(0, 200);

  await c.env.DB.prepare(
    `INSERT INTO tx_templates (id, org_id, ledger_id, name, type, category_id, account_id, currency, amount_cents, funding_source, note, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      orgId,
      body.ledger_id || null,
      name,
      type,
      body.category_id || null,
      body.account_id || null,
      currency,
      amountCents,
      funding,
      note,
      user.id,
      now
    )
    .run();

  return c.json({ id }, 201);
});

orgRoutes.delete('/orgs/:orgId/templates/:tplId', requireAuth, requireOrgRole('member'), async (c) => {
  const orgId = c.get('orgId')!;
  const tplId = c.req.param('tplId');
  await c.env.DB.prepare('DELETE FROM tx_templates WHERE id = ? AND org_id = ?')
    .bind(tplId, orgId)
    .run();
  return c.json({ ok: true });
});

// Batch CSV / iCost / WeChat / Alipay Bill Import (closed-loop Import!)
orgRoutes.post('/orgs/:orgId/import-csv', requireAuth, requireOrgRole('member'), async (c) => {
  const orgId = c.get('orgId')!;
  const user = c.get('user');
  const body = (await c.req.json().catch(() => ({}))) as {
    ledger_id?: string;
    account_id?: string | null;
    rows?: Array<{
      date: string;
      type: 'expense' | 'income';
      category_name?: string;
      amount_cents: number;
      currency?: string;
      note?: string;
    }>;
  };

  if (!Array.isArray(body.rows) || body.rows.length === 0) {
    return c.json({ error: '没有可导入的账单行' }, 400);
  }
  const rows = body.rows.slice(0, 500);

  const [ledgersRes, catsRes, orgRow, accountsMap] = await Promise.all([
    c.env.DB.prepare('SELECT id FROM ledgers WHERE org_id = ? AND is_archived = 0 ORDER BY is_default DESC LIMIT 1')
      .bind(orgId)
      .first<{ id: string }>(),
    c.env.DB.prepare('SELECT id, type, name FROM categories WHERE org_id = ? AND is_archived = 0')
      .bind(orgId)
      .all<{ id: string; type: string; name: string }>(),
    c.env.DB.prepare('SELECT base_currency FROM organizations WHERE id = ?')
      .bind(orgId)
      .first<{ base_currency: string }>(),
    loadAccountsMap(c.env, orgId),
  ]);

  const ledgerId = body.ledger_id || ledgersRes?.id;
  if (!ledgerId) return c.json({ error: '请先创建账本' }, 400);
  const baseCur = orgRow?.base_currency || 'CNY';
  const rateMap = await loadOrgRateMap(c.env, orgId, baseCur);
  const targetAccount = body.account_id ? accountsMap.get(body.account_id) : undefined;

  const catLookup = new Map<string, string>();
  let fallbackExpCat: string | null = null;
  let fallbackIncCat: string | null = null;
  for (const cat of catsRes.results) {
    catLookup.set(`${cat.type}:${cat.name}`, cat.id);
    if (cat.type === 'expense' && !fallbackExpCat) fallbackExpCat = cat.id;
    if (cat.type === 'income' && !fallbackIncCat) fallbackIncCat = cat.id;
  }

  const now = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [];
  let accountDelta = 0;
  let importedCount = 0;

  for (const r of rows) {
    const amt = Math.round(Number(r.amount_cents || 0));
    if (amt <= 0) continue;
    const type = r.type === 'income' ? 'income' : 'expense';
    const cur = (r.currency || baseCur).toUpperCase();
    const rate = cur === baseCur ? 1 : rateMap.get(cur) || getDefaultExchangeRate(cur, baseCur);
    const baseAmt = Math.round(amt * rate);
    const occurredAt =
      r.date && /^\d{4}-\d{2}-\d{2}/.test(r.date)
        ? r.date.length === 10
          ? `${r.date}T12:00:00`
          : r.date.replace(' ', 'T').slice(0, 19)
        : now.slice(0, 19);
    const catId =
      (r.category_name && catLookup.get(`${type}:${r.category_name.trim()}`)) ||
      (type === 'income' ? fallbackIncCat : fallbackExpCat);

    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO transactions (
           id, org_id, ledger_id, type, category_id, account_id, to_account_id,
           currency, amount_cents, exchange_rate, base_amount_cents, fee_cents,
           occurred_at, note, tags_json, recorded_by, payer_user_id, funding_source,
           reimbursement_status, reimbursed_by_tx_id, parent_tx_id, settlement_to_user_id,
           attachments_json, version, is_deleted, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 0, ?, ?, '[]', ?, ?, 'org_account', 'none', NULL, NULL, NULL, '[]', 1, 0, ?, ?)`
      ).bind(
        generateId('tx'),
        orgId,
        ledgerId,
        type,
        catId,
        body.account_id || null,
        cur,
        amt,
        rate,
        baseAmt,
        occurredAt,
        (r.note || '').slice(0, 300),
        user.id,
        user.id,
        now,
        now
      )
    );
    if (body.account_id && targetAccount) {
      const accAmt = amountInAccountCurrency(
        { currency: cur, amount_cents: amt, base_amount_cents: baseAmt },
        targetAccount.currency,
        baseCur,
        rateMap
      );
      accountDelta += type === 'income' ? accAmt : -accAmt;
    }
    importedCount++;
  }

  if (body.account_id && accountDelta !== 0) {
    stmts.push(
      c.env.DB.prepare(
        'UPDATE accounts SET balance_cents = balance_cents + ?, version = version + 1, updated_at = ? WHERE id = ? AND org_id = ?'
      ).bind(accountDelta, now, body.account_id, orgId)
    );
  }

  // Execute in chunks of 80 statements for D1 batch safety
  for (let i = 0; i < stmts.length; i += 80) {
    await c.env.DB.batch(stmts.slice(i, i + 80));
  }

  await writeAuditLog(c.env, {
    orgId,
    actorUserId: user.id,
    action: 'import',
    entityType: 'transaction',
    entityId: ledgerId,
    summary: `批量导入了 ${importedCount} 笔账单`,
  });
  await broadcastOrgEvent(c.env, orgId, {
    type: 'tx:changed',
    actorId: user.id,
    actorName: user.name,
    summary: `${user.name} 导入了 ${importedCount} 笔账单`,
  });

  return c.json({ ok: true, imported: importedCount });
});

export default orgRoutes;
