import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import type { AppVariables, Env } from './types';
import { resolveUserFromToken, SESSION_COOKIE_NAME } from './lib/auth';
import { getLiveRatesForBase } from './lib/rates';
import { runDueRecurringRules } from './lib/recurring';
import authRoutes from './routes/auth';
import orgRoutes from './routes/orgs';
import ledgerRoutes from './routes/ledgers';
import accountRoutes from './routes/accounts';
import txRoutes from './routes/transactions';
import statsRoutes from './routes/stats';
import attachmentRoutes from './routes/attachments';
import friendRoutes from './routes/friends';
import apiKeyRoutes from './routes/apiKeys';
import { createMcpRoutes } from './routes/mcp';

export { OrgSyncRoom } from './durable/OrgSyncRoom';

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

app.onError((err, c) => {
  console.error('[CoCost API Error]', err);
  return c.json({ error: err.message || '服务内部错误' }, 500);
});

app.get('/api/health', (c) =>
  c.json({ ok: true, service: 'tally', time: new Date().toISOString() })
);

app.route('/api/auth', authRoutes);
app.route('/api', orgRoutes);
app.route('/api', ledgerRoutes);
app.route('/api', accountRoutes);
app.route('/api', txRoutes);
app.route('/api', statsRoutes);
app.route('/api', attachmentRoutes);
app.route('/api', friendRoutes);
app.route('/api', apiKeyRoutes);
app.route(
  '/api',
  createMcpRoutes((req, env, ctx) => Promise.resolve(app.fetch(req, env, ctx)))
);

// WebSocket endpoint routed to per-organization Durable Object
app.get('/ws/orgs/:orgId', async (c) => {
  const upgrade = c.req.header('Upgrade');
  if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
    return c.text('Expected WebSocket upgrade', 426);
  }

  const orgId = c.req.param('orgId');
  const token = getCookie(c, SESSION_COOKIE_NAME);
  const user = await resolveUserFromToken(c.env, token);
  if (!user) {
    return c.text('Unauthorized', 401);
  }

  const member = await c.env.DB.prepare(
    'SELECT nickname FROM org_members WHERE org_id = ? AND user_id = ?'
  )
    .bind(orgId, user.id)
    .first<{ nickname: string | null }>();

  if (!member) {
    return c.text('Forbidden', 403);
  }

  const displayName = member.nickname || user.name;
  const id = c.env.ORG_SYNC_ROOM.idFromName(orgId);
  const stub = c.env.ORG_SYNC_ROOM.get(id);

  const forwardUrl = new URL(c.req.url);
  forwardUrl.searchParams.set('orgId', orgId);
  forwardUrl.searchParams.set('userId', user.id);
  forwardUrl.searchParams.set('name', displayName);
  forwardUrl.searchParams.set('avatarColor', user.avatar_color);

  return stub.fetch(new Request(forwardUrl.toString(), c.req.raw));
});

// Fallback to Cloudflare Workers Static Assets (SPA)
app.all('*', async (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Not found', 404);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      Promise.all([
        runDueRecurringRules(env),
        getLiveRatesForBase(env, 'CNY', { forceRefresh: true }),
        getLiveRatesForBase(env, 'USD', { forceRefresh: true }),
      ])
    );
  },
};
