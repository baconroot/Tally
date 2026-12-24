import { Hono } from 'hono';
import type { Organization, User } from '@shared/types';
import type { AppVariables, Env } from '../types';
import { requireAuth, requireOrgRole } from '../lib/auth';
import { generateId } from '../lib/crypto';
import { broadcastOrgEvent } from '../lib/realtime';
import { deleteBlob, getBlob, putBlob } from '../lib/storage';

const attachmentRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const ALLOWED_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
]);
const ALLOWED_AVATAR_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const MAX_BYTES = 5 * 1024 * 1024; // 5MB
const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2MB

function extForMime(mime: string): string {
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/gif') return 'gif';
  if (mime === 'application/pdf') return 'pdf';
  return 'jpg';
}

// Upload current user's custom avatar to Cloudflare R2
attachmentRoutes.post('/avatars/me', requireAuth, async (c) => {
  const user = c.get('user');
  const formData = await c.req.formData().catch(() => null);
  if (!formData) return c.json({ error: '无效的上传请求' }, 400);

  const file = formData.get('file');
  if (!(file instanceof File)) return c.json({ error: '请选择头像图片' }, 400);
  if (!ALLOWED_AVATAR_TYPES.has(file.type)) {
    return c.json({ error: '头像仅支持 JPG / PNG / WebP / GIF' }, 400);
  }
  if (file.size > MAX_AVATAR_BYTES) {
    return c.json({ error: '头像图片不能超过 2MB' }, 400);
  }

  const ext = extForMime(file.type);
  const key = `avatars/users/${user.id}/${generateId('avt')}.${ext}`;
  await putBlob(c.env, key, await file.arrayBuffer(), {
    contentType: file.type,
    customMetadata: { userId: user.id },
  });

  // Best-effort cleanup of previous avatar object
  if (user.avatar_url && user.avatar_url.startsWith('/api/avatars/')) {
    const oldKey = user.avatar_url.slice('/api/avatars/'.length);
    if (oldKey.startsWith(`avatars/users/${user.id}/`)) {
      deleteBlob(c.env, oldKey).catch(() => undefined);
    }
  }

  const avatarUrl = `/api/avatars/${key}`;
  await c.env.DB.prepare('UPDATE users SET avatar_url = ? WHERE id = ?')
    .bind(avatarUrl, user.id)
    .run();

  const updated = await c.env.DB.prepare(
    'SELECT id, email, name, avatar_color, avatar_url, created_at FROM users WHERE id = ?'
  )
    .bind(user.id)
    .first<User>();

  return c.json({ avatar_url: avatarUrl, user: updated }, 201);
});

// Upload group (多人账本分组) custom avatar to Cloudflare R2
attachmentRoutes.post(
  '/orgs/:orgId/avatar',
  requireAuth,
  requireOrgRole('admin'),
  async (c) => {
    const orgId = c.get('orgId')!;
    const user = c.get('user');
    const formData = await c.req.formData().catch(() => null);
    if (!formData) return c.json({ error: '无效的上传请求' }, 400);

    const file = formData.get('file');
    if (!(file instanceof File)) return c.json({ error: '请选择分组头像图片' }, 400);
    if (!ALLOWED_AVATAR_TYPES.has(file.type)) {
      return c.json({ error: '头像仅支持 JPG / PNG / WebP / GIF' }, 400);
    }
    if (file.size > MAX_AVATAR_BYTES) {
      return c.json({ error: '头像图片不能超过 2MB' }, 400);
    }

    const prev = await c.env.DB.prepare('SELECT avatar_url FROM organizations WHERE id = ?')
      .bind(orgId)
      .first<{ avatar_url?: string | null }>();

    const ext = extForMime(file.type);
    const key = `avatars/orgs/${orgId}/${generateId('gav')}.${ext}`;
    await putBlob(c.env, key, await file.arrayBuffer(), {
      contentType: file.type,
      customMetadata: { orgId },
    });

    if (prev?.avatar_url && prev.avatar_url.startsWith('/api/avatars/')) {
      const oldKey = prev.avatar_url.slice('/api/avatars/'.length);
      if (oldKey.startsWith(`avatars/orgs/${orgId}/`)) {
        deleteBlob(c.env, oldKey).catch(() => undefined);
      }
    }

    const avatarUrl = `/api/avatars/${key}`;
    const now = new Date().toISOString();
    await c.env.DB.prepare('UPDATE organizations SET avatar_url = ?, updated_at = ? WHERE id = ?')
      .bind(avatarUrl, now, orgId)
      .run();

    await broadcastOrgEvent(c.env, orgId, {
      type: 'org:changed',
      actorId: user.id,
      actorName: user.name,
      summary: '更新了分组头像',
    });

    const updated = await c.env.DB.prepare('SELECT * FROM organizations WHERE id = ?')
      .bind(orgId)
      .first<Organization>();

    return c.json({ avatar_url: avatarUrl, organization: updated }, 201);
  }
);

// Authenticated avatar streaming from R2
attachmentRoutes.get('/avatars/*', requireAuth, async (c) => {
  const prefix = '/api/avatars/';
  const urlPath = new URL(c.req.url).pathname;
  const key = decodeURIComponent(urlPath.slice(prefix.length));

  if (
    (!key.startsWith('avatars/users/') && !key.startsWith('avatars/orgs/')) ||
    key.includes('..')
  ) {
    return c.json({ error: '无权访问该资源' }, 403);
  }

  const obj = await getBlob(c.env, key);
  if (!obj) return c.json({ error: '头像不存在' }, 404);

  const headers = new Headers();
  headers.set('Content-Type', obj.contentType);
  headers.set('Cache-Control', 'private, max-age=31536000, immutable');
  if (obj.etag) headers.set('ETag', obj.etag);
  return new Response(obj.body, { headers });
});

attachmentRoutes.post(
  '/orgs/:orgId/attachments',
  requireAuth,
  requireOrgRole('member'),
  async (c) => {
    const orgId = c.get('orgId')!;
    const formData = await c.req.formData().catch(() => null);
    if (!formData) return c.json({ error: '无效的上传请求' }, 400);

    const file = formData.get('file');
    if (!(file instanceof File)) {
      return c.json({ error: '请选择要上传的文件' }, 400);
    }

    if (!ALLOWED_TYPES.has(file.type)) {
      return c.json({ error: '仅支持 JPG / PNG / WebP / PDF' }, 400);
    }
    if (file.size > MAX_BYTES) {
      return c.json({ error: '单张票据不能超过 5MB' }, 400);
    }

    const ext =
      file.type === 'image/webp'
        ? 'webp'
        : file.type === 'image/png'
          ? 'png'
          : file.type === 'application/pdf'
            ? 'pdf'
            : 'jpg';
    const key = `receipts/${orgId}/${generateId('att')}.${ext}`;
    const arrayBuffer = await file.arrayBuffer();

    await putBlob(c.env, key, arrayBuffer, {
      contentType: file.type,
      customMetadata: { orgId, originalName: file.name },
    });

    return c.json(
      {
        attachment: {
          key,
          name: file.name || `receipt.${ext}`,
          size: file.size,
          contentType: file.type,
        },
      },
      201
    );
  }
);

attachmentRoutes.get(
  '/orgs/:orgId/attachments/*',
  requireAuth,
  requireOrgRole('viewer'),
  async (c) => {
    const orgId = c.get('orgId')!;
    const prefix = `/api/orgs/${orgId}/attachments/`;
    const urlPath = new URL(c.req.url).pathname;
    const key = decodeURIComponent(urlPath.slice(prefix.length));

    // Strict tenant isolation on R2 object key
    if (!key.startsWith(`receipts/${orgId}/`) || key.includes('..')) {
      return c.json({ error: '无权访问该资源' }, 403);
    }

    const obj = await getBlob(c.env, key);
    if (!obj) return c.json({ error: '票据不存在' }, 404);

    const headers = new Headers();
    headers.set('Content-Type', obj.contentType);
    headers.set('Cache-Control', 'private, max-age=86400');
    if (obj.etag) headers.set('ETag', obj.etag);
    return new Response(obj.body, { headers });
  }
);

export default attachmentRoutes;
