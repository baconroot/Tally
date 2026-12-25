import type { Context, ExecutionContext as HonoExecutionContext, Next } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { ApiKeyPermission, OrgRole, User } from '@shared/types';
import type { ApiKeyAuthContext, AppVariables, Env } from '../types';
import { generateToken, sha256Hex } from './crypto';

export const SESSION_COOKIE_NAME = 'cocost_session';
export const API_KEY_PREFIX = 'tly_live_';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const API_KEY_CACHE_TTL_SECONDS = 300; // 5 minutes (instant delete on revoke)

interface SessionCacheRecord {
  userId: string;
  expiresAt: string;
}

interface ApiKeyCacheRecord {
  id: string;
  userId: string;
  name: string;
  permission: ApiKeyPermission;
  allowedOrgIds: string[] | null;
  expiresAt: string | null;
  lastUsedAt: string | null;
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

export function setSessionCookie(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  token: string
): void {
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

export async function resolveUserFromToken(
  env: Env,
  token: string | undefined
): Promise<User | null> {
  if (!token) return null;

  let userId: string | null = null;
  let expiresAt: string | null = null;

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

export async function resolveAuthFromApiKey(
  env: Env,
  rawKey: string,
  executionCtx?: HonoExecutionContext
): Promise<{ user: User; apiKey: ApiKeyAuthContext } | null> {
  if (!rawKey.startsWith(API_KEY_PREFIX) || rawKey.length < 24) {
    return null;
  }

  const keyHash = await sha256Hex(rawKey);
  const cacheKey = `apikey:${keyHash}`;

  let record: ApiKeyCacheRecord | null = null;
  try {
    const cached = await env.APP_KV.get<ApiKeyCacheRecord>(cacheKey, 'json');
    if (cached && cached.id && cached.userId) {
      record = cached;
    }
  } catch {
    // fall through to D1
  }

  if (!record) {
    const row = await env.DB.prepare(
      `SELECT id, user_id, name, permission, allowed_orgs_json, expires_at, last_used_at, revoked_at
       FROM api_keys WHERE key_hash = ?`
    )
      .bind(keyHash)
      .first<{
        id: string;
        user_id: string;
        name: string;
        permission: ApiKeyPermission;
        allowed_orgs_json: string | null;
        expires_at: string | null;
        last_used_at: string | null;
        revoked_at: string | null;
      }>();

    if (!row || row.revoked_at) return null;

    let allowedOrgIds: string[] | null = null;
    if (row.allowed_orgs_json) {
      try {
        const parsed = JSON.parse(row.allowed_orgs_json);
        if (Array.isArray(parsed)) {
          allowedOrgIds = parsed.map(String);
        }
      } catch {
        allowedOrgIds = null;
      }
    }

    record = {
      id: row.id,
      userId: row.user_id,
      name: row.name,
      permission: row.permission,
      allowedOrgIds,
      expiresAt: row.expires_at,
      lastUsedAt: row.last_used_at,
    };

    try {
      await env.APP_KV.put(cacheKey, JSON.stringify(record), {
        expirationTtl: API_KEY_CACHE_TTL_SECONDS,
      });
    } catch {
      // non-fatal
    }
  }

  if (record.expiresAt && new Date(record.expiresAt).getTime() <= Date.now()) {
    return null;
  }

  const user = await env.DB.prepare(
    'SELECT id, email, name, avatar_color, avatar_url, created_at FROM users WHERE id = ?'
  )
    .bind(record.userId)
    .first<User>();

  if (!user) return null;

  // Throttled non-blocking last_used_at update (at most once every 5 minutes)
  const lastUsedMs = record.lastUsedAt ? new Date(record.lastUsedAt).getTime() : 0;
  if (Date.now() - lastUsedMs > 5 * 60_000) {
    const nowIso = new Date().toISOString();
    const updatedRecord: ApiKeyCacheRecord = { ...record, lastUsedAt: nowIso };
    const touchPromise = Promise.all([
      env.DB.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?')
        .bind(nowIso, record.id)
        .run()
        .catch(() => undefined),
      env.APP_KV.put(cacheKey, JSON.stringify(updatedRecord), {
        expirationTtl: API_KEY_CACHE_TTL_SECONDS,
      }).catch(() => undefined),
    ]);
    if (executionCtx?.waitUntil) {
      executionCtx.waitUntil(touchPromise);
    } else {
      touchPromise.catch(() => undefined);
    }
  }

  return {
    user,
    apiKey: {
      id: record.id,
      name: record.name,
      permission: record.permission,
      allowedOrgIds: record.allowedOrgIds,
    },
  };
}

export function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const m = headerValue.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

export async function requireAuth(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  next: Next
) {
  const bearer = extractBearerToken(c.req.header('Authorization'));
  if (bearer) {
    let execCtx: HonoExecutionContext | undefined;
    try {
      execCtx = c.executionCtx;
    } catch {
      execCtx = undefined;
    }
    const resolved = await resolveAuthFromApiKey(c.env, bearer, execCtx);
    if (!resolved) {
      return c.json({ error: 'API 密钥无效、已吊销或已过期' }, 401);
    }
    c.set('user', resolved.user);
    c.set('sessionToken', '');
    c.set('authType', 'api_key');
    c.set('apiKey', resolved.apiKey);
    await next();
    return;
  }

  const token = getCookie(c, SESSION_COOKIE_NAME);
  const user = await resolveUserFromToken(c.env, token);
  if (!user || !token) {
    return c.json({ error: '请先登录' }, 401);
  }
  c.set('user', user);
  c.set('sessionToken', token);
  c.set('authType', 'session');
  await next();
}

/**
 * Strictly requires an interactive browser session (prevents API keys from minting or revoking API keys).
 */
export async function requireSessionAuth(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  next: Next
) {
  if (c.req.header('Authorization')) {
    return c.json({ error: 'API 密钥不可用于管理密钥，请在网页端操作' }, 403);
  }
  const token = getCookie(c, SESSION_COOKIE_NAME);
  const user = await resolveUserFromToken(c.env, token);
  if (!user || !token) {
    return c.json({ error: '请先登录' }, 401);
  }
  c.set('user', user);
  c.set('sessionToken', token);
  c.set('authType', 'session');
  await next();
}

const ROLE_WEIGHT: Record<OrgRole, number> = {
  viewer: 1,
  member: 2,
  admin: 3,
  owner: 4,
};

const API_KEY_MAX_ROLE: Record<ApiKeyPermission, OrgRole> = {
  read: 'viewer',
  write: 'member',
  admin: 'admin',
};

export function hasRole(actual: OrgRole | undefined, minRole: OrgRole): boolean {
  if (!actual) return false;
  return ROLE_WEIGHT[actual] >= ROLE_WEIGHT[minRole];
}

export function capRoleByApiKey(memberRole: OrgRole, apiKey?: ApiKeyAuthContext): OrgRole {
  if (!apiKey) return memberRole;
  const maxRole = API_KEY_MAX_ROLE[apiKey.permission];
  return ROLE_WEIGHT[memberRole] <= ROLE_WEIGHT[maxRole] ? memberRole : maxRole;
}

export function isOrgAllowedForApiKey(orgId: string, apiKey?: ApiKeyAuthContext): boolean {
  if (!apiKey || apiKey.allowedOrgIds === null) return true;
  return apiKey.allowedOrgIds.includes(orgId);
}

export function requireOrgRole(minRole: OrgRole = 'viewer') {
  return async (c: Context<{ Bindings: Env; Variables: AppVariables }>, next: Next) => {
    const orgId = c.req.param('orgId');
    const user = c.get('user');
    const apiKey = c.get('apiKey');
    if (!orgId || !user) {
      return c.json({ error: '缺少分组信息' }, 400);
    }

    if (!isOrgAllowedForApiKey(orgId, apiKey)) {
      return c.json({ error: '当前 API 密钥无权访问该分组' }, 403);
    }

    const member = await c.env.DB.prepare(
      'SELECT role FROM org_members WHERE org_id = ? AND user_id = ?'
    )
      .bind(orgId, user.id)
      .first<{ role: OrgRole }>();

    if (!member) {
      return c.json({ error: '您不属于该分组' }, 403);
    }

    const effectiveRole = capRoleByApiKey(member.role, apiKey);
    if (!hasRole(effectiveRole, minRole)) {
      return c.json(
        { error: apiKey ? '当前 API 密钥权限不足' : '当前角色无操作权限' },
        403
      );
    }

    c.set('orgId', orgId);
    c.set('orgRole', effectiveRole);
    await next();
  };
}
