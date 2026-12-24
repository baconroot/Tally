import { DurableObject } from 'cloudflare:workers';
import type { RealtimeEvent } from '@shared/types';

interface SocketMeta {
  userId: string;
  name: string;
  avatarColor: string;
  orgId: string;
}

/**
 * Per-organization real-time sync room using Cloudflare Durable Objects
 * with WebSocket Hibernation API (zero idle duration billing + free tier SQLite DO support).
 */
export class OrgSyncRoom extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Internal broadcast endpoint invoked by Worker API mutations
    if (url.pathname === '/broadcast' && request.method === 'POST') {
      const payload = (await request.json()) as RealtimeEvent;
      this.broadcast(payload);
      return Response.json({ ok: true, clients: this.ctx.getWebSockets().length });
    }

    // WebSocket upgrade from authenticated client
    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const userId = url.searchParams.get('userId') || 'unknown';
      const name = url.searchParams.get('name') || '成员';
      const avatarColor = url.searchParams.get('avatarColor') || '#3B82F6';
      const orgId = url.searchParams.get('orgId') || '';

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      const meta: SocketMeta = { userId, name, avatarColor, orgId };
      this.ctx.acceptWebSocket(server, [`user:${userId}`]);
      server.serializeAttachment(meta);

      // Broadcast updated online presence list to everyone in the room
      this.broadcastPresence(orgId);

      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    try {
      const parsed = JSON.parse(message) as { type?: string };
      if (parsed.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', timestamp: new Date().toISOString() }));
      } else if (parsed.type === 'presence') {
        const meta = ws.deserializeAttachment() as SocketMeta | null;
        this.broadcastPresence(meta?.orgId || '');
      }
    } catch {
      // Ignore malformed client frames
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const meta = ws.deserializeAttachment() as SocketMeta | null;
    try {
      ws.close();
    } catch {
      // already closed
    }
    this.broadcastPresence(meta?.orgId || '');
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    const meta = ws.deserializeAttachment() as SocketMeta | null;
    try {
      ws.close();
    } catch {
      // ignore
    }
    this.broadcastPresence(meta?.orgId || '');
  }

  private getOnlineUsers(): Array<{ userId: string; name: string; avatarColor: string }> {
    const map = new Map<string, { userId: string; name: string; avatarColor: string }>();
    for (const ws of this.ctx.getWebSockets()) {
      const meta = ws.deserializeAttachment() as SocketMeta | null;
      if (meta && meta.userId) {
        map.set(meta.userId, {
          userId: meta.userId,
          name: meta.name,
          avatarColor: meta.avatarColor,
        });
      }
    }
    return Array.from(map.values());
  }

  private broadcastPresence(orgId: string): void {
    const event: RealtimeEvent = {
      type: 'presence',
      orgId,
      onlineUsers: this.getOnlineUsers(),
      timestamp: new Date().toISOString(),
    };
    this.broadcast(event);
  }

  private broadcast(event: RealtimeEvent): void {
    const serialized = JSON.stringify({
      ...event,
      timestamp: event.timestamp || new Date().toISOString(),
    });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(serialized);
      } catch {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    }
  }
}
