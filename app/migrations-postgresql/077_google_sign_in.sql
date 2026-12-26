ALTER TABLE users ADD COLUMN google_subject TEXT UNIQUE;
ALTER TABLE pilot_registration_requests ADD COLUMN google_subject TEXT UNIQUE;

CREATE TABLE google_sign_in_flows (
  browser_hash TEXT PRIMARY KEY,
  state_hash TEXT NOT NULL,
  nonce TEXT NOT NULL,
  verifier TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX google_sign_in_flows_expiry ON google_sign_in_flows(expires_at);

CREATE TABLE google_sign_in_proofs (
  browser_hash TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('register', 'link')),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX google_sign_in_proofs_expiry ON google_sign_in_proofs(expires_at);
