import type { Context, Next } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { OrgRole, User } from '@shared/types';
import type { AppVariables, Env } from '../types';
import { generateToken } from './crypto';

export const SESSION_COOKIE_NAME = 'cocost_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

interface SessionCacheRecord {
  userId: string;
  expiresAt: string;
}

export async function createSession(env: Env, userId: string): Promise<string> {
  const token = generateToken(32);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000).toISOString();

  await env.DB.prepare(
    'INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  )
    .bind(token, userId, expiresAt, now.toISOString())
    .run();

  // Edge cache in Cloudflare KV
  try {
    await env.APP_KV.put(
      `session:${token}`,
      JSON.stringify({ userId, expiresAt } satisfies SessionCacheRecord),
      { expirationTtl: SESSION_TTL_SECONDS }
    );
  } catch {
    // Non-fatal if KV temporarily unavailable; D1 remains source of truth
  }

  return token;
}

export async function destroySession(env: Env, token: string): Promise<void> {
  await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
  try {
    await env.APP_KV.delete(`session:${token}`);
  } catch {
    // ignore
  }
}

export function setSessionCookie(c: Context<{ Bindings: Env; Variables: AppVariables }>, token: string): void {
  const isHttps = new URL(c.req.url).protocol === 'https:';
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(c: Context<{ Bindings: Env; Variables: AppVariables }>): void {
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
}

export async function resolveUserFromToken(env: Env, token: string | undefined): Promise<User | null> {
  if (!token) return null;

  let userId: string | null = null;
  let expiresAt: string | null = null;

  // Fast edge lookup in KV
  try {
    const cached = await env.APP_KV.get<SessionCacheRecord>(`session:${token}`, 'json');
    if (cached && cached.userId) {
      userId = cached.userId;
      expiresAt = cached.expiresAt;
    }
  } catch {
    // fall through to D1
  }

  if (!userId) {
    const row = await env.DB.prepare('SELECT user_id, expires_at FROM sessions WHERE token = ?')
      .bind(token)
      .first<{ user_id: string; expires_at: string }>();
    if (!row) return null;
    userId = row.user_id;
    expiresAt = row.expires_at;
  }

  if (expiresAt && new Date(expiresAt).getTime() < Date.now()) {
    await destroySession(env, token);
    return null;
  }

  const user = await env.DB.prepare(
    'SELECT id, email, name, avatar_color, avatar_url, created_at FROM users WHERE id = ?'
  )
    .bind(userId)
    .first<User>();

  return user || null;
}

export async function requireAuth(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  next: Next
) {
  const token = getCookie(c, SESSION_COOKIE_NAME);
  const user = await resolveUserFromToken(c.env, token);
  if (!user || !token) {
    return c.json({ error: '请先登录' }, 401);
  }
  c.set('user', user);
  c.set('sessionToken', token);
  await next();
}

const ROLE_WEIGHT: Record<OrgRole, number> = {
  viewer: 1,
  member: 2,
  admin: 3,
  owner: 4,
};

export function hasRole(actual: OrgRole | undefined, minRole: OrgRole): boolean {
  if (!actual) return false;
  return ROLE_WEIGHT[actual] >= ROLE_WEIGHT[minRole];
}

export function requireOrgRole(minRole: OrgRole = 'viewer') {
  return async (c: Context<{ Bindings: Env; Variables: AppVariables }>, next: Next) => {
    const orgId = c.req.param('orgId');
    const user = c.get('user');
    if (!orgId || !user) {
      return c.json({ error: '缺少分组信息' }, 400);
    }

    const member = await c.env.DB.prepare(
      'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
    )
      .bind(orgId, user.id)
      .first<{ role: OrgRole }>();

    if (!member) {
      return c.json({ error: '您不属于该分组' }, 403);
    }

    if (!hasRole(member.role, minRole)) {
      return c.json({ error: '当前角色无操作权限' }, 403);
    }

    c.set('orgId', orgId);
    c.set('orgRole', member.role);
    await next();
  };
}
