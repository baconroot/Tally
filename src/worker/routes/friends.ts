import { Hono } from 'hono';
import type { FriendItem, FriendRequestItem, UserSearchResult } from '@shared/types';
import { friendRequestSchema, respondFriendSchema } from '@shared/validation';
import type { AppVariables, Env } from '../types';
import { requireAuth } from '../lib/auth';
import { generateId } from '../lib/crypto';

const friendRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

// List accepted friends + incoming/outgoing requests
friendRoutes.get('/friends', requireAuth, async (c) => {
  const user = c.get('user');

  const [acceptedRes, incomingRes, outgoingRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT f.id as friendship_id, u.id as user_id, u.name, u.email, u.avatar_color, u.avatar_url, f.updated_at as since
       FROM friendships f
       JOIN users u ON u.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END
       WHERE (f.requester_id = ? OR f.addressee_id = ?) AND f.status = 'accepted'
       ORDER BY u.name ASC`
    )
      .bind(user.id, user.id, user.id)
      .all<FriendItem>(),

    c.env.DB.prepare(
      `SELECT f.id, u.id as user_id, u.name, u.email, u.avatar_color, u.avatar_url, f.created_at
       FROM friendships f
       JOIN users u ON u.id = f.requester_id
       WHERE f.addressee_id = ? AND f.status = 'pending'
       ORDER BY f.created_at DESC`
    )
      .bind(user.id)
      .all<FriendRequestItem>(),

    c.env.DB.prepare(
      `SELECT f.id, u.id as user_id, u.name, u.email, u.avatar_color, u.avatar_url, f.created_at
       FROM friendships f
       JOIN users u ON u.id = f.addressee_id
       WHERE f.requester_id = ? AND f.status = 'pending'
       ORDER BY f.created_at DESC`
    )
      .bind(user.id)
      .all<FriendRequestItem>(),
  ]);

  return c.json({
    friends: acceptedRes.results,
    incoming: incomingRes.results,
    outgoing: outgoingRes.results,
  });
});

// Search users by email or nickname (WeChat-style "添加好友")
friendRoutes.get('/users/search', requireAuth, async (c) => {
  const user = c.get('user');
  const q = (c.req.query('q') || '').trim();
  if (q.length < 2) {
    return c.json({ users: [] });
  }

  const pattern = `%${q.toLowerCase()}%`;
  const [usersRes, relsRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, name, email, avatar_color, avatar_url
       FROM users
       WHERE LOWER(email) LIKE ? OR LOWER(name) LIKE ?
       LIMIT 15`
    )
      .bind(pattern, pattern)
      .all<{ id: string; name: string; email: string; avatar_color: string; avatar_url?: string | null }>(),
    c.env.DB.prepare(
      `SELECT requester_id, addressee_id, status FROM friendships
       WHERE requester_id = ? OR addressee_id = ?`
    )
      .bind(user.id, user.id)
      .all<{ requester_id: string; addressee_id: string; status: string }>(),
  ]);

  const relMap = new Map<string, UserSearchResult['relation']>();
  for (const r of relsRes.results) {
    const otherId = r.requester_id === user.id ? r.addressee_id : r.requester_id;
    if (r.status === 'accepted') {
      relMap.set(otherId, 'friend');
    } else if (r.status === 'pending') {
      relMap.set(otherId, r.requester_id === user.id ? 'pending_out' : 'pending_in');
    }
  }

  const users: UserSearchResult[] = usersRes.results.map((u) => ({
    ...u,
    relation: u.id === user.id ? 'self' : relMap.get(u.id) || 'none',
  }));

  return c.json({ users });
});

// Send friend request (by email or user_id)
friendRoutes.post('/friends/request', requireAuth, async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = friendRequestSchema.safeParse(body);
  if (!parsed.success || (!parsed.data.email && !parsed.data.user_id)) {
    return c.json({ error: '请输入好友邮箱或选择用户' }, 400);
  }

  const target = parsed.data.user_id
    ? await c.env.DB.prepare('SELECT id, name, email, avatar_color FROM users WHERE id = ?')
        .bind(parsed.data.user_id)
        .first<{ id: string; name: string; email: string; avatar_color: string }>()
    : await c.env.DB.prepare('SELECT id, name, email, avatar_color FROM users WHERE LOWER(email) = ?')
        .bind(parsed.data.email!.toLowerCase())
        .first<{ id: string; name: string; email: string; avatar_color: string }>();

  if (!target) {
    return c.json({ error: '未找到该用户，对方需先注册账号' }, 404);
  }
  if (target.id === user.id) {
    return c.json({ error: '不能添加自己为好友' }, 400);
  }

  const existing = await c.env.DB.prepare(
    `SELECT * FROM friendships
     WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)
     LIMIT 1`
  )
    .bind(user.id, target.id, target.id, user.id)
    .first<{ id: string; requester_id: string; addressee_id: string; status: string }>();

  const now = new Date().toISOString();

  if (existing) {
    if (existing.status === 'accepted') {
      return c.json({ status: 'accepted', message: '你们已经是好友了' });
    }
    if (existing.status === 'pending' && existing.requester_id === target.id) {
      // Mutual request -> auto-accept!
      await c.env.DB.prepare(
        "UPDATE friendships SET status = 'accepted', updated_at = ? WHERE id = ?"
      )
        .bind(now, existing.id)
        .run();
      return c.json({ status: 'accepted', message: `已与 ${target.name} 成为好友` });
    }
    if (existing.status === 'pending') {
      return c.json({ status: 'pending', message: '已发送过好友申请，请等待对方通过' });
    }
    // Previously rejected -> re-open as pending from current user
    await c.env.DB.prepare(
      "UPDATE friendships SET requester_id = ?, addressee_id = ?, status = 'pending', updated_at = ? WHERE id = ?"
    )
      .bind(user.id, target.id, now, existing.id)
      .run();
    return c.json({ status: 'pending', message: `已向 ${target.name} 发送好友申请` }, 201);
  }

  const id = generateId('frd');
  await c.env.DB.prepare(
    `INSERT INTO friendships (id, requester_id, addressee_id, status, created_at, updated_at)
     VALUES (?, ?, ?, 'pending', ?, ?)`
  )
    .bind(id, user.id, target.id, now, now)
    .run();

  return c.json({ id, status: 'pending', message: `已向 ${target.name} 发送好友申请` }, 201);
});

// Accept or reject incoming friend request
friendRoutes.post('/friends/requests/:id/respond', requireAuth, async (c) => {
  const user = c.get('user');
  const reqId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = respondFriendSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: '参数无效' }, 400);
  }

  const row = await c.env.DB.prepare(
    "SELECT * FROM friendships WHERE id = ? AND addressee_id = ? AND status = 'pending'"
  )
    .bind(reqId, user.id)
    .first<{ id: string }>();

  if (!row) {
    return c.json({ error: '好友申请不存在或已处理' }, 404);
  }

  const nextStatus = parsed.data.action === 'accept' ? 'accepted' : 'rejected';
  await c.env.DB.prepare('UPDATE friendships SET status = ?, updated_at = ? WHERE id = ?')
    .bind(nextStatus, new Date().toISOString(), reqId)
    .run();

  return c.json({ ok: true, status: nextStatus });
});

// Remove friend
friendRoutes.delete('/friends/:userId', requireAuth, async (c) => {
  const user = c.get('user');
  const targetUserId = c.req.param('userId');
  await c.env.DB.prepare(
    `DELETE FROM friendships
     WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`
  )
    .bind(user.id, targetUserId, targetUserId, user.id)
    .run();

  return c.json({ ok: true });
});

export default friendRoutes;
