-- The consent text a test's page must show (sha256 prefix, as the page sends it). /signup refuses any other hash, so
-- a signup is only stored with the exact wording the page was published with. NULL for tests registered before.
ALTER TABLE tests ADD COLUMN consent_hash TEXT;
