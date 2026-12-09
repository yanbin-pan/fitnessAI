-- Waitlist sign-ups for zabaione.app (Cloudflare D1).
-- Apply with: npx wrangler d1 execute zabaione-waitlist --remote --file=schema.sql
CREATE TABLE IF NOT EXISTS signups (
  email      TEXT PRIMARY KEY,           -- lower-cased, trimmed
  created_at TEXT NOT NULL,              -- ISO time of the first sign-up
  form       TEXT,                       -- which form: top or bottom
  heard      TEXT,                       -- optional "how did you hear" answer
  utm_source TEXT, utm_medium TEXT, utm_campaign TEXT,
  utm_content TEXT,                      -- which link: bio, dm, a creator's name
  referrer   TEXT,                       -- host only, never the full URL
  country    TEXT,                       -- two-letter code from Cloudflare
  lang       TEXT,                       -- browser language
  consent    INTEGER NOT NULL DEFAULT 0, -- 1 = ticked "tips and news too" (separate from the waitlist itself)
  code       TEXT,                       -- this person's own referral code
  invited_by TEXT                        -- the referral code they arrived with
);
CREATE INDEX IF NOT EXISTS signups_created ON signups(created_at);
CREATE UNIQUE INDEX IF NOT EXISTS signups_code ON signups(code);
CREATE INDEX IF NOT EXISTS signups_invited_by ON signups(invited_by);
