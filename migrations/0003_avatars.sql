-- CoCost D1 Migration 0003: Custom User Avatars & Group (多人账本分组) Avatars

ALTER TABLE users ADD COLUMN avatar_url TEXT;
ALTER TABLE organizations ADD COLUMN avatar_url TEXT;
ALTER TABLE organizations ADD COLUMN avatar_color TEXT NOT NULL DEFAULT '#007DFF';
