-- Opportunity Engine edge (Cloudflare D1). Ids are AUTOINCREMENT so they are never reused: the local worker syncs
-- each table by "id greater than the last one I saw".

CREATE TABLE tests (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,              -- live | ended
  project_name TEXT,
  url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Cookieless analytics: no IP, no user agent, no cookie. visitor_hash = sha256(daily salt, test, ip, ua), so the
-- same visitor is recognizable for one day only.
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  test_id TEXT NOT NULL,
  variant TEXT,
  type TEXT NOT NULL,                -- pageview | scroll | cta_click | fake_door_click
  path TEXT,
  referrer_host TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  utm_content TEXT,
  utm_term TEXT,
  value TEXT,
  visitor_hash TEXT,
  country TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX events_test ON events (test_id);

-- Waitlist signups: express consent (CASL) recorded with its time and the hash of the consent text shown.
CREATE TABLE signups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  test_id TEXT NOT NULL,
  variant TEXT,
  email TEXT NOT NULL,
  consented_at TEXT NOT NULL,
  consent_text_hash TEXT,
  survey_token TEXT NOT NULL,
  manage_token TEXT NOT NULL,
  visitor_hash TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  referrer_host TEXT,
  unsubscribed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX signups_test_email ON signups (test_id, email);
CREATE UNIQUE INDEX signups_survey_token ON signups (survey_token);
CREATE UNIQUE INDEX signups_manage_token ON signups (manage_token);
CREATE INDEX signups_visitor ON signups (test_id, visitor_hash, created_at);

CREATE TABLE survey_answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  signup_id INTEGER NOT NULL,
  test_id TEXT NOT NULL,
  answers TEXT NOT NULL,             -- JSON array of 3 strings
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX survey_answers_signup ON survey_answers (signup_id);

-- Change logs so unsubscribes and deletions reach the local database too.
CREATE TABLE unsubscribes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  signup_id INTEGER NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE deletions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  signup_id INTEGER NOT NULL,
  test_id TEXT NOT NULL,
  at TEXT NOT NULL
);
