export type OrgRole = 'owner' | 'admin' | 'member' | 'viewer';
export type OrgKind = 'personal' | 'group';
export type ApiKeyPermission = 'read' | 'write' | 'admin';

export interface ApiKeyItem {
  id: string;
  name: string;
  key_prefix: string;
  permission: ApiKeyPermission;
  allowed_org_ids: string[] | null;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export type AccountType =
  | 'cash'
  | 'bank'
  | 'alipay'
  | 'wechat'
  | 'credit'
  | 'investment'
  | 'receivable'
  | 'payable';

export type TransactionType =
  | 'expense'
  | 'income'
  | 'transfer'
  | 'refund'
  | 'reimbursement_payout'
  | 'debt_settlement';

export type FundingSource = 'org_account' | 'member_advance' | 'member_split';
export type ReimbursementStatus = 'none' | 'pending' | 'reimbursed';
export type SplitShareMode = 'equal' | 'exact' | 'percent';

export interface User {
  id: string;
  email: string;
  name: string;
  avatar_color: string;
  avatar_url?: string | null;
  created_at: string;
}

export interface MemberPreview {
  user_id: string;
  name: string;
  avatar_color: string;
  avatar_url?: string | null;
}

export interface Organization {
  id: string;
  name: string;
  description: string;
  kind?: OrgKind;
  base_currency: string;
  icon: string;
  avatar_url?: string | null;
  avatar_color?: string;
  color_habit: 'cn' | 'intl';
  allow_member_view_assets: number;
  created_by: string;
  created_at: string;
  updated_at: string;
  role?: OrgRole;
  member_count?: number;
  ledger_count?: number;
  member_previews?: MemberPreview[];
}

export interface OrgMember {
  id: string;
  org_id: string;
  user_id: string;
  role: OrgRole;
  nickname: string | null;
  joined_at: string;
  name: string;
  email: string;
  avatar_color: string;
  avatar_url?: string | null;
}

export interface FriendItem {
  friendship_id: string;
  user_id: string;
  name: string;
  email: string;
  avatar_color: string;
  avatar_url?: string | null;
  since: string;
}

export interface FriendRequestItem {
  id: string;
  user_id: string;
  name: string;
  email: string;
  avatar_color: string;
  avatar_url?: string | null;
  created_at: string;
}

export interface UserSearchResult {
  id: string;
  name: string;
  email: string;
  avatar_color: string;
  avatar_url?: string | null;
  relation: 'self' | 'friend' | 'pending_out' | 'pending_in' | 'none';
}

export interface OrgInvite {
  id: string;
  org_id: string;
  token: string;
  role: OrgRole;
  created_by: string;
  max_uses: number;
  used_count: number;
  expires_at: string;
  revoked: number;
  created_at: string;
}

export interface Ledger {
  id: string;
  org_id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  currency: string | null;
  monthly_budget_cents: number;
  is_default: number;
  is_archived: number;
  sort_order: number;
  created_at: string;
}

export interface Account {
  id: string;
  org_id: string;
  name: string;
  type: AccountType;
  currency: string;
  balance_cents: number;
  initial_balance_cents: number;
  credit_limit_cents: number;
  include_in_net_worth: number;
  is_archived: number;
  icon: string;
  color: string;
  note: string;
  sort_order: number;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: string;
  org_id: string;
  type: 'expense' | 'income';
  name: string;
  icon: string;
  color: string;
  parent_id: string | null;
  sort_order: number;
  is_archived: number;
}

export interface AttachmentMeta {
  key: string;
  name: string;
  size: number;
  contentType: string;
}

export interface TransactionSplit {
  id: string;
  org_id: string;
  transaction_id: string;
  user_id: string;
  share_mode: SplitShareMode;
  share_value: number;
  amount_cents: number;
  base_amount_cents: number;
  user_name?: string;
  user_avatar_color?: string;
}

export interface Transaction {
  id: string;
  org_id: string;
  ledger_id: string;
  type: TransactionType;
  category_id: string | null;
  account_id: string | null;
  to_account_id: string | null;
  currency: string;
  amount_cents: number;
  exchange_rate: number;
  base_amount_cents: number;
  fee_cents: number;
  occurred_at: string;
  note: string;
  tags: string[];
  recorded_by: string;
  payer_user_id: string | null;
  funding_source: FundingSource;
  reimbursement_status: ReimbursementStatus;
  reimbursed_by_tx_id: string | null;
  parent_tx_id: string | null;
  settlement_to_user_id: string | null;
  attachments: AttachmentMeta[];
  version: number;
  is_deleted: number;
  created_at: string;
  updated_at: string;
  splits?: TransactionSplit[];
  refunded_base_cents?: number;
}

export interface RecurringRule {
  id: string;
  org_id: string;
  ledger_id: string;
  name: string;
  type: 'expense' | 'income';
  category_id: string | null;
  account_id: string | null;
  currency: string;
  amount_cents: number;
  exchange_rate: number;
  payer_user_id: string | null;
  funding_source: FundingSource;
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
  next_run_date: string;
  note: string;
  is_active: number;
  created_by: string;
  created_at: string;
}

export interface ExchangeRateItem {
  org_id: string;
  from_currency: string;
  to_currency: string;
  rate: number;
  updated_at: string;
}

export interface AuditLog {
  id: string;
  org_id: string;
  actor_user_id: string;
  actor_name?: string;
  actor_avatar_color?: string;
  action: string;
  entity_type: string;
  entity_id: string;
  summary: string;
  before_json: string | null;
  after_json: string | null;
  created_at: string;
}

export interface SettlementTransfer {
  from_user_id: string;
  from_name: string;
  from_avatar_color: string;
  from_avatar_url?: string | null;
  to_user_id: string;
  to_name: string;
  to_avatar_color: string;
  to_avatar_url?: string | null;
  amount_base_cents: number;
}

export interface MemberClearingSummary {
  user_id: string;
  name: string;
  avatar_color: string;
  avatar_url?: string | null;
  pending_reimbursement_base_cents: number;
  pending_reimbursement_count: number;
  split_paid_base_cents: number;
  split_owed_base_cents: number;
  split_net_base_cents: number;
}

export interface RealtimeEvent {
  type:
    | 'presence'
    | 'tx:changed'
    | 'account:changed'
    | 'ledger:changed'
    | 'category:changed'
    | 'member:changed'
    | 'org:changed'
    | 'org:deleted'
    | 'rates:changed'
    | 'recurring:changed'
    | 'pong';
  orgId?: string;
  actorId?: string;
  actorName?: string;
  summary?: string;
  entityId?: string;
  timestamp?: string;
  onlineUsers?: Array<{ userId: string; name: string; avatarColor: string }>;
}
