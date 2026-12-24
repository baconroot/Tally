import type { Env } from '../types';

interface KvBlobMeta {
  contentType: string;
  size: number;
  uploaded: string;
  originalName?: string;
}

const KV_BLOB_PREFIX = 'blob:';

/**
 * Unified Cloudflare object storage adapter:
 * Uses R2 (`RECEIPTS_R2`) when enabled on the account, and transparently falls back
 * to Cloudflare KV binary storage (`APP_KV`, up to 25 MiB per object) when R2 is not bound.
 */
export async function putBlob(
  env: Env,
  key: string,
  data: ArrayBuffer | string,
  opts: { contentType: string; customMetadata?: Record<string, string> }
): Promise<void> {
  if (env.RECEIPTS_R2) {
    await env.RECEIPTS_R2.put(key, data, {
      httpMetadata: { contentType: opts.contentType },
      customMetadata: opts.customMetadata,
    });
    return;
  }

  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  const meta: KvBlobMeta = {
    contentType: opts.contentType,
    size: bytes.byteLength,
    uploaded: new Date().toISOString(),
    originalName: opts.customMetadata?.originalName,
  };
  await env.APP_KV.put(`${KV_BLOB_PREFIX}${key}`, bytes.buffer as ArrayBuffer, { metadata: meta });
}

export async function getBlob(
  env: Env,
  key: string
): Promise<{ body: BodyInit; contentType: string; etag?: string } | null> {
  if (env.RECEIPTS_R2) {
    const obj = await env.RECEIPTS_R2.get(key);
    if (!obj) return null;
    return {
      body: obj.body,
      contentType: obj.httpMetadata?.contentType || 'application/octet-stream',
      etag: obj.httpEtag,
    };
  }

  const res = await env.APP_KV.getWithMetadata<KvBlobMeta>(`${KV_BLOB_PREFIX}${key}`, 'arrayBuffer');
  if (!res.value) return null;
  return {
    body: res.value,
    contentType: res.metadata?.contentType || 'application/octet-stream',
  };
}

export async function deleteBlob(env: Env, key: string): Promise<void> {
  if (env.RECEIPTS_R2) {
    await env.RECEIPTS_R2.delete(key);
    return;
  }
  await env.APP_KV.delete(`${KV_BLOB_PREFIX}${key}`);
}

export async function listBlobs(
  env: Env,
  prefix: string,
  limit = 30
): Promise<Array<{ key: string; size: number; uploaded: string }>> {
  if (env.RECEIPTS_R2) {
    const listed = await env.RECEIPTS_R2.list({ prefix, limit });
    return listed.objects
      .map((obj) => ({
        key: obj.key,
        size: obj.size,
        uploaded: obj.uploaded.toISOString(),
      }))
      .sort((a, b) => b.uploaded.localeCompare(a.uploaded));
  }

  const kvPrefix = `${KV_BLOB_PREFIX}${prefix}`;
  const listed = await env.APP_KV.list<KvBlobMeta>({ prefix: kvPrefix, limit });
  return listed.keys
    .map((k) => ({
      key: k.name.slice(KV_BLOB_PREFIX.length),
      size: k.metadata?.size ?? 0,
      uploaded: k.metadata?.uploaded || new Date().toISOString(),
    }))
    .sort((a, b) => b.uploaded.localeCompare(a.uploaded));
}
