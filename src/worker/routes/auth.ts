import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { AVATAR_COLORS } from '@shared/defaults';
import type { User } from '@shared/types';
import { loginSchema, registerSchema, sendCodeSchema } from '@shared/validation';
import type { AppVariables, Env } from '../types';
import {
  capRoleByApiKey,
  clearSessionCookie,
  createSession,
  destroySession,
  isOrgAllowedForApiKey,
  requireAuth,
  SESSION_COOKIE_NAME,
  setSessionCookie,
} from '../lib/auth';
import { generateId, hashPassword, verifyPassword } from '../lib/crypto';
import { ensurePersonalSpace, listUserOrganizations } from '../lib/orgBootstrap';
import { broadcastOrgEvent, writeAuditLog } from '../lib/realtime';
import {
  generateVerificationCode,
  isEmailVerificationEnabled,
  sendVerificationCodeEmail,
} from '../lib/email';
import { isTurnstileEnabled, verifyTurnstileToken } from '../lib/turnstile';

const EMAIL_CODE_TTL_SECONDS = 600;
const EMAIL_CODE_COOLDOWN_SECONDS = 60;
const EMAIL_CODE_MAX_ATTEMPTS = 5;
const EMAIL_CODE_IP_HOURLY_LIMIT = 15;

interface StoredEmailCode {
  code: string;
  attempts: number;
  createdAt: number;
}

function timingSafeEqualCode(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

const authRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

// Public auth config (exposes non-secret Turnstile site key & email verification mode)
authRoutes.get('/config', (c) => {
  const turnstileEnabled = isTurnstileEnabled(c.env);
  return c.json({
    turnstileEnabled,
    turnstileSiteKey: turnstileEnabled ? c.env.TURNSTILE_SITE_KEY!.trim() : null,
    emailVerificationEnabled: isEmailVerificationEnabled(c.env),
  });
});

authRoutes.post('/send-code', async (c) => {
  if (!isEmailVerificationEnabled(c.env)) {
    return c.json({ error: '当前环境未启用邮箱验证码' }, 400);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = sendCodeSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '请输入有效邮箱地址' }, 400);
  }

  const remoteIp = c.req.header('CF-Connecting-IP') || 'local';
  const check = await verifyTurnstileToken(c.env, parsed.data.turnstileToken, remoteIp);
  if (!check.ok) {
    return c.json({ error: check.error }, 400);
  }

  const email = parsed.data.email.toLowerCase();

  const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: string }>();
  if (existing) {
    return c.json({ error: '该邮箱已注册，请直接登录' }, 409);
  }

  // Per-email cooldown check (60s)
  const cooldownKey = `email_code_cd:${email}`;
  const cooldownUntilRaw = await c.env.APP_KV.get(cooldownKey);
  if (cooldownUntilRaw) {
    const remainingSec = Math.max(
      1,
      Math.ceil((Number(cooldownUntilRaw) - Date.now()) / 1000)
    );
    return c.json(
      { error: `发送过于频繁，请 ${remainingSec} 秒后再试`, retryAfter: remainingSec },
      429
    );
  }

  // Per-IP hourly quota to protect Resend daily quota
  const ipKey = `email_code_ip:${remoteIp}`;
  const ipCount = Number((await c.env.APP_KV.get(ipKey)) || '0');
  if (ipCount >= EMAIL_CODE_IP_HOURLY_LIMIT) {
    return c.json({ error: '操作过于频繁，请稍后再试' }, 429);
  }

  const code = generateVerificationCode();
  const sent = await sendVerificationCodeEmail(c.env, email, code);
  if (!sent.ok) {
    return c.json({ error: sent.error }, 502);
  }

  const record: StoredEmailCode = {
    code,
    attempts: 0,
    createdAt: Date.now(),
  };

  await Promise.all([
    c.env.APP_KV.put(`email_code:${email}`, JSON.stringify(record), {
      expirationTtl: EMAIL_CODE_TTL_SECONDS,
    }),
    c.env.APP_KV.put(
      cooldownKey,
      String(Date.now() + EMAIL_CODE_COOLDOWN_SECONDS * 1000),
      { expirationTtl: EMAIL_CODE_COOLDOWN_SECONDS }
    ),
    c.env.APP_KV.put(ipKey, String(ipCount + 1), { expirationTtl: 3600 }),
  ]);

  return c.json({
    ok: true,
    cooldown: EMAIL_CODE_COOLDOWN_SECONDS,
    expiresIn: EMAIL_CODE_TTL_SECONDS,
  });
});

authRoutes.post('/register', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
  }

  const email = parsed.data.email.toLowerCase();
  const { password, name, inviteToken, verificationCode } = parsed.data;
  const emailVerifyRequired = isEmailVerificationEnabled(c.env);

  if (emailVerifyRequired) {
    if (!verificationCode) {
      return c.json({ error: '请输入 6 位邮箱验证码' }, 400);
    }
    const codeKey = `email_code:${email}`;
    const storedRaw = await c.env.APP_KV.get(codeKey);
    if (!storedRaw) {
      return c.json({ error: '验证码已过期或未发送，请重新获取' }, 400);
    }

    let stored: StoredEmailCode | null = null;
    try {
      stored = JSON.parse(storedRaw) as StoredEmailCode;
    } catch {
      stored = null;
    }
    if (!stored?.code) {
      await c.env.APP_KV.delete(codeKey);
      return c.json({ error: '验证码已失效，请重新获取' }, 400);
    }

    if (!timingSafeEqualCode(stored.code, verificationCode)) {
      const nextAttempts = (stored.attempts || 0) + 1;
      if (nextAttempts >= EMAIL_CODE_MAX_ATTEMPTS) {
        await c.env.APP_KV.delete(codeKey);
        return c.json({ error: '验证码错误次数过多，请重新获取' }, 400);
      }
      const elapsedSec = Math.floor((Date.now() - (stored.createdAt || Date.now())) / 1000);
      const remainingTtl = Math.max(60, EMAIL_CODE_TTL_SECONDS - elapsedSec);
      await c.env.APP_KV.put(
        codeKey,
        JSON.stringify({ ...stored, attempts: nextAttempts }),
        { expirationTtl: remainingTtl }
      );
      return c.json({ error: '邮箱验证码不正确' }, 400);
    }
  } else {
    const check = await verifyTurnstileToken(
      c.env,
      parsed.data.turnstileToken,
      c.req.header('CF-Connecting-IP')
    );
    if (!check.ok) {
      return c.json({ error: check.error }, 400);
    }
  }

  const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: string }>();
  if (existing) {
    return c.json({ error: '该邮箱已注册' }, 409);
  }

  if (emailVerifyRequired) {
    await c.env.APP_KV.delete(`email_code:${email}`);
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
  const apiKey = c.get('apiKey');
  await ensurePersonalSpace(c.env, { id: user.id, name: user.name });
  const allOrgs = await listUserOrganizations(c.env, user.id);
  const organizations = apiKey
    ? allOrgs
        .filter((o) => isOrgAllowedForApiKey(o.id, apiKey))
        .map((o) => ({ ...o, role: o.role ? capRoleByApiKey(o.role, apiKey) : o.role }))
    : allOrgs;
  return c.json({
    user,
    organizations,
    ...(apiKey
      ? {
          apiKey: {
            id: apiKey.id,
            name: apiKey.name,
            permission: apiKey.permission,
            allowed_org_ids: apiKey.allowedOrgIds,
          },
        }
      : {}),
  });
});

authRoutes.patch('/me', requireAuth, async (c) => {
  if (c.get('authType') === 'api_key') {
    return c.json({ error: '请通过网页端修改个人资料' }, 403);
  }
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
