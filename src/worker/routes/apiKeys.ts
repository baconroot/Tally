import { Hono } from 'hono';
import type { ApiKeyItem, ApiKeyPermission } from '@shared/types';
import { createApiKeySchema } from '@shared/validation';
import type { AppVariables, Env } from '../types';
import { API_KEY_PREFIX, requireSessionAuth } from '../lib/auth';
import { generateId, generateToken, sha256Hex } from '../lib/crypto';

const apiKeyRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const MAX_ACTIVE_KEYS_PER_USER = 30;

interface ApiKeyRow {
  id: string;
  user_id: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  permission: ApiKeyPermission;
  allowed_orgs_json: string | null;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

function serializeKey(row: ApiKeyRow): ApiKeyItem {
  let allowedOrgIds: string[] | null = null;
  if (row.allowed_orgs_json) {
    try {
      const parsed = JSON.parse(row.allowed_orgs_json);
      if (Array.isArray(parsed)) allowedOrgIds = parsed.map(String);
    } catch {
      allowedOrgIds = null;
    }
  }
  return {
    id: row.id,
    name: row.name,
    key_prefix: row.key_prefix,
    permission: row.permission,
    allowed_org_ids: allowedOrgIds,
    expires_at: row.expires_at,
    last_used_at: row.last_used_at,
    revoked_at: row.revoked_at,
    created_at: row.created_at,
  };
}

// List API keys (browser session only)
apiKeyRoutes.get('/api-keys', requireSessionAuth, async (c) => {
  const user = c.get('user');
  const res = await c.env.DB.prepare(
    `SELECT id, user_id, name, key_prefix, key_hash, permission, allowed_orgs_json,
            expires_at, last_used_at, revoked_at, created_at
     FROM api_keys
     WHERE user_id = ? AND revoked_at IS NULL
     ORDER BY created_at DESC`
  )
    .bind(user.id)
    .all<ApiKeyRow>();

  return c.json({
    apiKeys: res.results.map(serializeKey),
  });
});

// Create a new API key (browser session only; raw secret returned ONCE)
apiKeyRoutes.post('/api-keys', requireSessionAuth, async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = createApiKeySchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数无效' }, 400);
  }

  const countRow = await c.env.DB.prepare(
    'SELECT COUNT(*) as cnt FROM api_keys WHERE user_id = ? AND revoked_at IS NULL'
  )
    .bind(user.id)
    .first<{ cnt: number }>();

  if (Number(countRow?.cnt || 0) >= MAX_ACTIVE_KEYS_PER_USER) {
    return c.json({ error: `最多同时保留 ${MAX_ACTIVE_KEYS_PER_USER} 个有效密钥，请先吊销不用的密钥` }, 400);
  }

  // Validate allowed_org_ids belong to the user if specified
  let allowedOrgIds: string[] | null = null;
  if (parsed.data.allowed_org_ids && parsed.data.allowed_org_ids.length > 0) {
    const uniqueIds = Array.from(new Set(parsed.data.allowed_org_ids));
    const placeholders = uniqueIds.map(() => '?').join(',');
    const memberOrgs = await c.env.DB.prepare(
      `SELECT org_id FROM org_members WHERE user_id = ? AND org_id IN (${placeholders})`
    )
      .bind(user.id, ...uniqueIds)
      .all<{ org_id: string }>();

    const validSet = new Set(memberOrgs.results.map((r) => r.org_id));
    const validIds = uniqueIds.filter((id) => validSet.has(id));
    if (validIds.length === 0) {
      return c.json({ error: '所选空间无效或无权限' }, 400);
    }
    allowedOrgIds = validIds;
  }

  const id = generateId('key');
  const rawSecret = `${API_KEY_PREFIX}${generateToken(32)}`;
  const keyHash = await sha256Hex(rawSecret);
  const keyPrefix = `${rawSecret.slice(0, 14)}…${rawSecret.slice(-4)}`;
  const now = new Date();
  const expiresAt =
    parsed.data.expires_in_days !== null && parsed.data.expires_in_days !== undefined
      ? new Date(now.getTime() + parsed.data.expires_in_days * 86_400_000).toISOString()
      : null;

  await c.env.DB.prepare(
    `INSERT INTO api_keys (
      id, user_id, name, key_prefix, key_hash, permission,
      allowed_orgs_json, expires_at, last_used_at, revoked_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`
  )
    .bind(
      id,
      user.id,
      parsed.data.name,
      keyPrefix,
      keyHash,
      parsed.data.permission,
      allowedOrgIds ? JSON.stringify(allowedOrgIds) : null,
      expiresAt,
      now.toISOString()
    )
    .run();

  const created = await c.env.DB.prepare('SELECT * FROM api_keys WHERE id = ?')
    .bind(id)
    .first<ApiKeyRow>();

  return c.json(
    {
      apiKey: created ? serializeKey(created) : null,
      secret: rawSecret,
    },
    201
  );
});

// Revoke an API key immediately (clears KV edge cache)
apiKeyRoutes.delete('/api-keys/:keyId', requireSessionAuth, async (c) => {
  const user = c.get('user');
  const keyId = c.req.param('keyId');

  const existing = await c.env.DB.prepare(
    'SELECT id, key_hash FROM api_keys WHERE id = ? AND user_id = ?'
  )
    .bind(keyId, user.id)
    .first<{ id: string; key_hash: string }>();

  if (!existing) {
    return c.json({ error: '密钥不存在' }, 404);
  }

  const now = new Date().toISOString();
  await c.env.DB.prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ?')
    .bind(now, existing.id)
    .run();

  await c.env.APP_KV.delete(`apikey:${existing.key_hash}`).catch(() => undefined);

  return c.json({ ok: true });
});

export default apiKeyRoutes;
