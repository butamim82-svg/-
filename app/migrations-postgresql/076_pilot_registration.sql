-- Manual approval is a separate trust decision; it never verifies a contact address.
ALTER TABLE users ADD COLUMN manual_approved_at TEXT;
CREATE TABLE pilot_registration_requests (
 id TEXT PRIMARY KEY,
 email TEXT UNIQUE,
 phone TEXT UNIQUE,
 display_name TEXT NOT NULL,
 password_hash TEXT NOT NULL,
 language TEXT NOT NULL DEFAULT 'ar' CHECK(language IN ('ar','en')),
 farm_json TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','rejected')),
 created_at TEXT NOT NULL,
 reviewed_at TEXT,
 reviewed_by TEXT REFERENCES platform_admin_accounts(id),
 user_id TEXT REFERENCES users(id),
 farm_id TEXT REFERENCES farms(id),
 CHECK ((email IS NOT NULL)::integer + (phone IS NOT NULL)::integer = 1)
);
CREATE INDEX pilot_registration_state_date ON pilot_registration_requests(state,created_at);
