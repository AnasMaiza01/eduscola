-- Feedback #737: an account's profile photo and cover. Data URIs, read only by
-- the appearance routes — never by the user-list SELECT. Twin: 0061_user_appearance.

ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_thumb TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS cover TEXT;
