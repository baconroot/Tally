import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { AVATAR_COLORS } from '@shared/defaults';
import type { User } from '@shared/types';
import { loginSchema, registerSchema } from '@shared/validation';
import type { AppVariables, Env } from '../types';
import {
  clearSessionCookie,
  createSession,
  destroySession,
  requireAuth,
  SESSION_COOKIE_NAME,
  setSessionCookie,
} from '../lib/auth';
import { generateId, hashPassword, verifyPassword } from '../lib/crypto';
import { ensurePersonalSpace, listUserOrganizations } from '../lib/orgBootstrap';
import { broadcastOrgEvent, writeAuditLog } from '../lib/realtime';
import { isTurnstileEnabled, verifyTurnstileToken } from '../lib/turnstile';

const authRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

// Public auth config (exposes non-secret Turnstile site key when enabled)
authRoutes.get('/config', (c) => {
  const enabled = isTurnstileEnabled(c.env);
  return c.json({
    turnstileEnabled: enabled,
    turnstileSiteKey: enabled ? c.env.TURNSTILE_SITE_KEY!.trim() : null,
  });
});

authRoutes.post('/register', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
  }

  const check = await verifyTurnstileToken(
    c.env,
    parsed.data.turnstileToken,
    c.req.header('CF-Connecting-IP')
  );
  if (!check.ok) {
    return c.json({ error: check.error }, 400);
  }

  const email = parsed.data.email.toLowerCase();
  const { password, name, inviteToken } = parsed.data;

  const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: string }>();
  if (existing) {
    return c.json({ error: '该邮箱已注册' }, 409);
  }

  const userId = generateId('usr');
  const { hash, salt } = await hashPassword(password);
  const avatarColor = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  const now = new Date().toISOString();

  await c.env.DB.prepare(
    'INSERT INTO users (id, email, name, password_hash, password_salt, avatar_color, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(userId, email, name, hash, salt, avatarColor, now)
    .run();

  // Always provision the user's independent Personal Bookkeeping Space (like iCost personal mode)
  const personalOrgId = await ensurePersonalSpace(c.env, { id: userId, name });
  let activeOrgId = personalOrgId;

  // If registering via group invite link, also join that shared group automatically
  if (inviteToken) {
    const invite = await c.env.DB.prepare(
      'SELECT * FROM org_invites WHERE token = ? AND revoked = 0'
    )
      .bind(inviteToken)
      .first<{
        id: string;
        org_id: string;
        role: string;
        max_uses: number;
        used_count: number;
        expires_at: string;
      }>();

    if (
      invite &&
      invite.used_count < invite.max_uses &&
      new Date(invite.expires_at).getTime() > Date.now()
    ) {
      await c.env.DB.batch([
        c.env.DB.prepare(
          'INSERT OR IGNORE INTO org_members (id, org_id, user_id, role, nickname, joined_at) VALUES (?, ?, ?, ?, NULL, ?)'
        ).bind(generateId('mem'), invite.org_id, userId, invite.role, now),
        c.env.DB.prepare('UPDATE org_invites SET used_count = used_count + 1 WHERE id = ?').bind(
          invite.id
        ),
      ]);
      activeOrgId = invite.org_id;
      await writeAuditLog(c.env, {
        orgId: invite.org_id,
        actorUserId: userId,
        action: 'member_join',
        entityType: 'member',
        entityId: userId,
        summary: `${name} 通过邀请链接加入分组`,
      });
      await broadcastOrgEvent(c.env, invite.org_id, {
        type: 'member:changed',
        actorId: userId,
        actorName: name,
        summary: `${name} 加入了分组`,
      });
    }
  }

  const token = await createSession(c.env, userId);
  setSessionCookie(c, token);

  const user: User = {
    id: userId,
    email,
    name,
    avatar_color: avatarColor,
    avatar_url: null,
    created_at: now,
  };
  const organizations = await listUserOrganizations(c.env, userId);

  return c.json({ user, organizations, activeOrgId }, 201);
});

authRoutes.post('/login', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
  }

  const check = await verifyTurnstileToken(
    c.env,
    parsed.data.turnstileToken,
    c.req.header('CF-Connecting-IP')
  );
  if (!check.ok) {
    return c.json({ error: check.error }, 400);
  }

  const email = parsed.data.email.toLowerCase();
  const row = await c.env.DB.prepare(
    'SELECT id, email, name, password_hash, password_salt, avatar_color, avatar_url, created_at FROM users WHERE email = ?'
  )
    .bind(email)
    .first<User & { password_hash: string; password_salt: string }>();

  if (!row) {
    return c.json({ error: '邮箱或密码错误' }, 401);
  }

  const valid = await verifyPassword(parsed.data.password, row.password_hash, row.password_salt);
  if (!valid) {
    return c.json({ error: '邮箱或密码错误' }, 401);
  }

  const token = await createSession(c.env, row.id);
  setSessionCookie(c, token);

  await ensurePersonalSpace(c.env, { id: row.id, name: row.name });

  const user: User = {
    id: row.id,
    email: row.email,
    name: row.name,
    avatar_color: row.avatar_color,
    avatar_url: row.avatar_url ?? null,
    created_at: row.created_at,
  };
  const organizations = await listUserOrganizations(c.env, row.id);
  return c.json({ user, organizations });
});

authRoutes.post('/logout', async (c) => {
  const token = getCookie(c, SESSION_COOKIE_NAME);
  if (token) {
    await destroySession(c.env, token);
  }
  clearSessionCookie(c);
  return c.json({ ok: true });
});

authRoutes.get('/me', requireAuth, async (c) => {
  const user = c.get('user');
  await ensurePersonalSpace(c.env, { id: user.id, name: user.name });
  const organizations = await listUserOrganizations(c.env, user.id);
  return c.json({ user, organizations });
});

authRoutes.patch('/me', requireAuth, async (c) => {
  const user = c.get('user');
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    avatar_color?: string;
    avatar_url?: string | null;
  };
  const name = body.name?.trim();
  const avatarColor = body.avatar_color?.trim();

  if (name !== undefined) {
    if (name.length === 0 || name.length > 40) {
      return c.json({ error: '昵称长度需在 1-40 个字之间' }, 400);
    }
    await c.env.DB.prepare('UPDATE users SET name = ? WHERE id = ?').bind(name, user.id).run();
  }
  if (avatarColor && /^#[0-9a-fA-F]{6}$/.test(avatarColor)) {
    await c.env.DB.prepare('UPDATE users SET avatar_color = ? WHERE id = ?')
      .bind(avatarColor, user.id)
      .run();
  }
  if (body.avatar_url === null) {
    await c.env.DB.prepare('UPDATE users SET avatar_url = NULL WHERE id = ?').bind(user.id).run();
  } else if (
    typeof body.avatar_url === 'string' &&
    (body.avatar_url.startsWith(`/api/avatars/avatars/users/${user.id}/`) ||
      body.avatar_url.startsWith(`/api/avatars/users/${user.id}/`))
  ) {
    await c.env.DB.prepare('UPDATE users SET avatar_url = ? WHERE id = ?')
      .bind(body.avatar_url, user.id)
      .run();
  }

  const updated = await c.env.DB.prepare(
    'SELECT id, email, name, avatar_color, avatar_url, created_at FROM users WHERE id = ?'
  )
    .bind(user.id)
    .first<User>();

  return c.json({ user: updated });
});

export default authRoutes;
