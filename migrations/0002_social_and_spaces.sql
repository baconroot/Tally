-- CoCost D1 Migration 0002: Personal Space + WeChat-style Friends & Group Spaces + Tags & Templates

ALTER TABLE organizations ADD COLUMN kind TEXT NOT NULL DEFAULT 'group';

CREATE INDEX IF NOT EXISTS idx_orgs_kind ON organizations(kind);

CREATE TABLE IF NOT EXISTS friendships (
  id TEXT PRIMARY KEY,
  requester_id TEXT NOT NULL,
  addressee_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'accepted' | 'rejected'
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(requester_id, addressee_id),
  FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (addressee_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_friendships_requester ON friendships(requester_id, status);
CREATE INDEX IF NOT EXISTS idx_friendships_addressee ON friendships(addressee_id, status);

CREATE TABLE IF NOT EXISTS org_tags (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#007DFF',
  created_at TEXT NOT NULL,
  UNIQUE(org_id, name),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_org_tags_org ON org_tags(org_id);

CREATE TABLE IF NOT EXISTS tx_templates (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  ledger_id TEXT,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'expense', -- 'expense' | 'income'
  category_id TEXT,
  account_id TEXT,
  currency TEXT NOT NULL DEFAULT 'CNY',
  amount_cents INTEGER NOT NULL DEFAULT 0,
  funding_source TEXT NOT NULL DEFAULT 'org_account',
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tx_templates_org ON tx_templates(org_id);
