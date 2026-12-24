import type { RealtimeEvent } from '@shared/types';
import type { Env } from '../types';

/**
 * Broadcasts a live mutation event to all connected clients in an organization's Durable Object room.
 */
export async function broadcastOrgEvent(
  env: Env,
  orgId: string,
  event: Omit<RealtimeEvent, 'orgId' | 'timestamp'>
): Promise<void> {
  try {
    const id = env.ORG_SYNC_ROOM.idFromName(orgId);
    const stub = env.ORG_SYNC_ROOM.get(id);
    await stub.fetch('https://org-sync.internal/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...event,
        orgId,
        timestamp: new Date().toISOString(),
      } satisfies RealtimeEvent),
    });
  } catch {
    // Realtime broadcast should never fail the primary database transaction
  }
}

export async function writeAuditLog(
  env: Env,
  params: {
    orgId: string;
    actorUserId: string;
    action: string;
    entityType: string;
    entityId: string;
    summary: string;
    before?: unknown;
    after?: unknown;
  }
): Promise<void> {
  const id = `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  await env.DB.prepare(
    `INSERT INTO audit_logs (id, org_id, actor_user_id, action, entity_type, entity_id, summary, before_json, after_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      params.orgId,
      params.actorUserId,
      params.action,
      params.entityType,
      params.entityId,
      params.summary,
      params.before !== undefined ? JSON.stringify(params.before) : null,
      params.after !== undefined ? JSON.stringify(params.after) : null,
      new Date().toISOString()
    )
    .run();
}
