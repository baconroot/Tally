-- CoCost D1 Initial Schema (Multi-Org Collaborative Bookkeeping)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  avatar_color TEXT NOT NULL DEFAULT '#3B82F6',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  base_currency TEXT NOT NULL DEFAULT 'CNY',
  icon TEXT NOT NULL DEFAULT 'building-2',
  color_habit TEXT NOT NULL DEFAULT 'cn', -- 'cn': expense red / income green; 'intl': expense slate / income emerald
  allow_member_view_assets INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS org_members (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member', -- 'owner' | 'admin' | 'member' | 'viewer'
  nickname TEXT,
  joined_at TEXT NOT NULL,
  UNIQUE(org_id, user_id),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_org_members_org ON org_members(org_id);
CREATE INDEX IF NOT EXISTS idx_org_members_user ON org_members(user_id);

CREATE TABLE IF NOT EXISTS org_invites (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'member',
  created_by TEXT NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 20,
  used_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_org_invites_org ON org_invites(org_id);
CREATE INDEX IF NOT EXISTS idx_org_invites_token ON org_invites(token);

CREATE TABLE IF NOT EXISTS ledgers (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT 'book-open',
  color TEXT NOT NULL DEFAULT '#10B981',
  currency TEXT,
  monthly_budget_cents INTEGER NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  is_archived INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ledgers_org ON ledgers(org_id);

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'cash', -- 'cash' | 'bank' | 'alipay' | 'wechat' | 'credit' | 'investment' | 'receivable' | 'payable'
  currency TEXT NOT NULL DEFAULT 'CNY',
  balance_cents INTEGER NOT NULL DEFAULT 0,
  initial_balance_cents INTEGER NOT NULL DEFAULT 0,
  credit_limit_cents INTEGER NOT NULL DEFAULT 0,
  include_in_net_worth INTEGER NOT NULL DEFAULT 1,
  is_archived INTEGER NOT NULL DEFAULT 0,
  icon TEXT NOT NULL DEFAULT 'wallet',
  color TEXT NOT NULL DEFAULT '#3B82F6',
  note TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_accounts_org ON accounts(org_id);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  type TEXT NOT NULL, -- 'expense' | 'income'
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'tag',
  color TEXT NOT NULL DEFAULT '#64748B',
  parent_id TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_archived INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_categories_org ON categories(org_id, type);

CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  ledger_id TEXT NOT NULL,
  type TEXT NOT NULL, -- 'expense' | 'income' | 'transfer' | 'refund' | 'reimbursement_payout' | 'debt_settlement'
  category_id TEXT,
  account_id TEXT,
  to_account_id TEXT,
  currency TEXT NOT NULL DEFAULT 'CNY',
  amount_cents INTEGER NOT NULL,
  exchange_rate REAL NOT NULL DEFAULT 1.0,
  base_amount_cents INTEGER NOT NULL,
  fee_cents INTEGER NOT NULL DEFAULT 0,
  occurred_at TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  recorded_by TEXT NOT NULL,
  payer_user_id TEXT,
  funding_source TEXT NOT NULL DEFAULT 'org_account', -- 'org_account' | 'member_advance' | 'member_split'
  reimbursement_status TEXT NOT NULL DEFAULT 'none', -- 'none' | 'pending' | 'reimbursed'
  reimbursed_by_tx_id TEXT,
  parent_tx_id TEXT,
  settlement_to_user_id TEXT,
  attachments_json TEXT NOT NULL DEFAULT '[]',
  version INTEGER NOT NULL DEFAULT 1,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (ledger_id) REFERENCES ledgers(id),
  FOREIGN KEY (recorded_by) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_tx_org_date ON transactions(org_id, is_deleted, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_tx_org_ledger_date ON transactions(org_id, ledger_id, is_deleted, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_tx_org_reimburse ON transactions(org_id, is_deleted, reimbursement_status);
CREATE INDEX IF NOT EXISTS idx_tx_org_funding ON transactions(org_id, is_deleted, funding_source);
CREATE INDEX IF NOT EXISTS idx_tx_parent ON transactions(parent_tx_id);

CREATE TABLE IF NOT EXISTS transaction_splits (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  transaction_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  share_mode TEXT NOT NULL DEFAULT 'equal', -- 'equal' | 'exact' | 'percent'
  share_value REAL NOT NULL DEFAULT 1,
  amount_cents INTEGER NOT NULL,
  base_amount_cents INTEGER NOT NULL,
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_splits_tx ON transaction_splits(transaction_id);
CREATE INDEX IF NOT EXISTS idx_splits_org_user ON transaction_splits(org_id, user_id);

CREATE TABLE IF NOT EXISTS recurring_rules (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  ledger_id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'expense', -- 'expense' | 'income'
  category_id TEXT,
  account_id TEXT,
  currency TEXT NOT NULL DEFAULT 'CNY',
  amount_cents INTEGER NOT NULL,
  exchange_rate REAL NOT NULL DEFAULT 1.0,
  payer_user_id TEXT,
  funding_source TEXT NOT NULL DEFAULT 'org_account',
  frequency TEXT NOT NULL DEFAULT 'monthly', -- 'daily' | 'weekly' | 'monthly' | 'yearly'
  next_run_date TEXT NOT NULL, -- YYYY-MM-DD
  note TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_recurring_next ON recurring_rules(is_active, next_run_date);

CREATE TABLE IF NOT EXISTS exchange_rates (
  org_id TEXT NOT NULL,
  from_currency TEXT NOT NULL,
  to_currency TEXT NOT NULL,
  rate REAL NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (org_id, from_currency, to_currency),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (actor_user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_audit_org_created ON audit_logs(org_id, created_at DESC);
