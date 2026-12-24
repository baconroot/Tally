import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { RealtimeEvent } from '@shared/types';

export interface OnlineUser {
  userId: string;
  name: string;
  avatarColor: string;
}

/**
 * Connects to the per-organization Cloudflare Durable Object WebSocket room.
 * Invalidates TanStack Query caches in milliseconds when any member makes a change.
 */
export function useOrgRealtime(
  orgId: string | null,
  currentUserId: string | null,
  onRemoteSummary?: (summary: string) => void
) {
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState<OnlineUser[]>([]);
  const callbackRef = useRef(onRemoteSummary);
  callbackRef.current = onRemoteSummary;

  useEffect(() => {
    if (!orgId || !currentUserId) {
      setConnected(false);
      setOnlineUsers([]);
      return;
    }

    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let closedByCleanup = false;
    let attempt = 0;

    const connect = () => {
      if (closedByCleanup) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws/orgs/${orgId}`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        attempt = 0;
        setConnected(true);
        pingTimer = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data) as RealtimeEvent;
          if (msg.type === 'pong') return;

          if (msg.type === 'presence' && msg.onlineUsers) {
            setOnlineUsers(msg.onlineUsers);
            return;
          }

          // Invalidate relevant queries immediately for sub-second collaborative sync
          if (msg.type === 'tx:changed') {
            queryClient.invalidateQueries({ queryKey: ['transactions', orgId] });
            queryClient.invalidateQueries({ queryKey: ['stats', orgId] });
            queryClient.invalidateQueries({ queryKey: ['clearing', orgId] });
            queryClient.invalidateQueries({ queryKey: ['bootstrap', orgId] });
            queryClient.invalidateQueries({ queryKey: ['audit', orgId] });
          } else if (
            msg.type === 'account:changed' ||
            msg.type === 'ledger:changed' ||
            msg.type === 'category:changed' ||
            msg.type === 'member:changed' ||
            msg.type === 'org:changed' ||
            msg.type === 'rates:changed'
          ) {
            queryClient.invalidateQueries({ queryKey: ['bootstrap', orgId] });
            queryClient.invalidateQueries({ queryKey: ['org-members', orgId] });
            queryClient.invalidateQueries({ queryKey: ['clearing', orgId] });
            queryClient.invalidateQueries({ queryKey: ['stats', orgId] });
            queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
          } else if (msg.type === 'org:deleted') {
            queryClient.removeQueries({ queryKey: ['bootstrap', orgId] });
            queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
          } else if (msg.type === 'recurring:changed') {
            queryClient.invalidateQueries({ queryKey: ['recurring', orgId] });
          }

          if (msg.summary && msg.actorId && msg.actorId !== currentUserId) {
            callbackRef.current?.(msg.summary);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (pingTimer) clearInterval(pingTimer);
        if (!closedByCleanup) {
          const delay = Math.min(10000, 800 * Math.pow(1.6, attempt++));
          reconnectTimer = setTimeout(connect, delay);
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        queryClient.invalidateQueries({ queryKey: ['bootstrap', orgId] });
        queryClient.invalidateQueries({ queryKey: ['transactions', orgId] });
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      closedByCleanup = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pingTimer) clearInterval(pingTimer);
      ws?.close();
    };
  }, [orgId, currentUserId, queryClient]);

  return { connected, onlineUsers };
}
