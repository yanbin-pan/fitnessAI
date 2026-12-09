-- 2026-12: launch funnel. Apply once to the existing database with:
--   wrangler d1 execute zabaione-waitlist --remote --file=migrations/0002_launch_funnel.sql
ALTER TABLE signups ADD COLUMN utm_content TEXT;   -- which link: bio, dm, a creator's name
ALTER TABLE signups ADD COLUMN consent     INTEGER NOT NULL DEFAULT 0; -- 1 = ticked "tips and news too"
ALTER TABLE signups ADD COLUMN code        TEXT;   -- this person's own referral code
ALTER TABLE signups ADD COLUMN invited_by  TEXT;   -- the referral code they arrived with
CREATE UNIQUE INDEX IF NOT EXISTS signups_code ON signups(code);
CREATE INDEX IF NOT EXISTS signups_invited_by ON signups(invited_by);
