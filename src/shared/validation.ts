import { z } from 'zod';

export const sendCodeSchema = z.object({
  email: z.string().trim().email('请输入有效邮箱地址').max(120),
  turnstileToken: z.string().trim().optional(),
});

export const registerSchema = z.object({
  email: z.string().trim().email('请输入有效邮箱地址').max(120),
  password: z.string().min(6, '密码至少 6 位').max(100),
  name: z.string().trim().min(1, '请输入昵称').max(40),
  verificationCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, '请输入 6 位数字验证码')
    .optional(),
  inviteToken: z.string().trim().optional(),
  turnstileToken: z.string().trim().optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email('请输入有效邮箱地址'),
  password: z.string().min(1, '请输入密码'),
  turnstileToken: z.string().trim().optional(),
});

export const createOrgSchema = z.object({
  name: z.string().trim().min(1, '请输入分组名称').max(60),
  description: z.string().trim().max(200).optional().default(''),
  kind: z.enum(['personal', 'group']).optional().default('group'),
  base_currency: z.string().trim().min(3).max(6).optional().default('CNY'),
  icon: z.string().trim().max(30).optional().default('collage'),
  avatar_color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).optional().default('#007DFF'),
  color_habit: z.enum(['cn', 'intl']).optional().default('cn'),
  member_user_ids: z.array(z.string().min(1)).max(50).optional().default([]),
});

export const updateOrgSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  description: z.string().trim().max(200).optional(),
  base_currency: z.string().trim().min(3).max(6).optional(),
  icon: z.string().trim().max(30).optional(),
  avatar_color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  avatar_url: z.string().trim().max(300).nullable().optional(),
  color_habit: z.enum(['cn', 'intl']).optional(),
  allow_member_view_assets: z.boolean().optional(),
});

export const friendRequestSchema = z.object({
  email: z.string().trim().email('请输入有效邮箱').optional(),
  user_id: z.string().trim().min(1).optional(),
});

export const respondFriendSchema = z.object({
  action: z.enum(['accept', 'reject']),
});

export const addFriendsToOrgSchema = z.object({
  user_ids: z.array(z.string().min(1)).min(1).max(50),
  role: z.enum(['admin', 'member', 'viewer']).optional().default('member'),
});

export const createInviteSchema = z.object({
  role: z.enum(['admin', 'member', 'viewer']).default('member'),
  max_uses: z.number().int().min(1).max(500).default(20),
  expires_in_hours: z.number().int().min(1).max(24 * 90).default(24 * 7),
});

export const createLedgerSchema = z.object({
  name: z.string().trim().min(1, '请输入账本名称').max(40),
  description: z.string().trim().max(160).optional().default(''),
  icon: z.string().trim().max(30).optional().default('notebook'),
  color: z.string().trim().max(20).optional().default('#F5B427'),
  currency: z.string().trim().min(3).max(6).nullable().optional(),
  monthly_budget_cents: z.number().int().min(0).optional().default(0),
});

export const createAccountSchema = z.object({
  name: z.string().trim().min(1, '请输入账户名称').max(40),
  type: z.enum(['cash', 'bank', 'alipay', 'wechat', 'credit', 'investment', 'receivable', 'payable']),
  currency: z.string().trim().min(3).max(6).default('CNY'),
  balance_cents: z.number().int().default(0),
  credit_limit_cents: z.number().int().min(0).optional().default(0),
  include_in_net_worth: z.boolean().optional().default(true),
  icon: z.string().trim().max(30).optional().default('wallet'),
  color: z.string().trim().max(20).optional().default('#F5B427'),
  note: z.string().trim().max(200).optional().default(''),
});

export const createCategorySchema = z.object({
  type: z.enum(['expense', 'income']),
  name: z.string().trim().min(1, '请输入分类名').max(24),
  icon: z.string().trim().max(48).optional().default('tag'),
  color: z.string().trim().max(20).optional().default('#DF6E5B'),
  parent_id: z.string().nullable().optional().default(null),
});

export const splitInputSchema = z.object({
  user_id: z.string().min(1),
  share_mode: z.enum(['equal', 'exact', 'percent']).default('equal'),
  share_value: z.number().min(0).default(1),
  amount_cents: z.number().int().min(0),
});

export const attachmentSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  size: z.number().int().min(0),
  contentType: z.string().min(1),
});

export const createTransactionSchema = z.object({
  ledger_id: z.string().min(1),
  type: z.enum(['expense', 'income', 'transfer', 'refund']),
  category_id: z.string().nullable().optional(),
  account_id: z.string().nullable().optional(),
  to_account_id: z.string().nullable().optional(),
  currency: z.string().trim().min(3).max(6).default('CNY'),
  amount_cents: z.number().int().positive('金额必须大于 0'),
  exchange_rate: z.number().positive().default(1),
  fee_cents: z.number().int().min(0).optional().default(0),
  occurred_at: z.string().min(10),
  note: z.string().max(400).optional().default(''),
  tags: z.array(z.string().trim().min(1).max(24)).max(10).optional().default([]),
  payer_user_id: z.string().nullable().optional(),
  funding_source: z.enum(['org_account', 'member_advance', 'member_split']).optional().default('org_account'),
  parent_tx_id: z.string().nullable().optional(),
  attachments: z.array(attachmentSchema).max(6).optional().default([]),
  splits: z.array(splitInputSchema).optional().default([]),
});

export const updateTransactionSchema = createTransactionSchema.partial().extend({
  version: z.number().int().min(1),
});

export const reimburseSchema = z.object({
  transaction_ids: z.array(z.string().min(1)).min(1),
  account_id: z.string().min(1, '请选择付款账户'),
  ledger_id: z.string().min(1).optional(),
  note: z.string().max(300).optional().default(''),
  occurred_at: z.string().optional(),
});

export const settleDebtSchema = z.object({
  from_user_id: z.string().min(1),
  to_user_id: z.string().min(1),
  ledger_id: z.string().min(1),
  amount_base_cents: z.number().int().positive(),
  note: z.string().max(300).optional().default('分摊平账'),
  occurred_at: z.string().optional(),
});

export const createRecurringSchema = z.object({
  ledger_id: z.string().min(1),
  name: z.string().trim().min(1).max(60),
  type: z.enum(['expense', 'income']),
  category_id: z.string().nullable().optional(),
  account_id: z.string().nullable().optional(),
  currency: z.string().trim().min(3).max(6).default('CNY'),
  amount_cents: z.number().int().positive(),
  exchange_rate: z.number().positive().default(1),
  payer_user_id: z.string().nullable().optional(),
  funding_source: z.enum(['org_account', 'member_advance']).default('org_account'),
  frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  next_run_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().max(300).optional().default(''),
});

export const createApiKeySchema = z.object({
  name: z.string().trim().min(1, '请输入密钥名称').max(50),
  permission: z.enum(['read', 'write', 'admin']).default('write'),
  allowed_org_ids: z.array(z.string().min(1)).max(50).nullable().optional().default(null),
  expires_in_days: z.number().int().min(1).max(3650).nullable().optional().default(90),
});
