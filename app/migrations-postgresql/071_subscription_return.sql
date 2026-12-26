-- Independent of farm operational data. No FK or plaintext contact in trial history.
CREATE TABLE trial_identity_claims (
 identity_digest TEXT PRIMARY KEY CHECK(identity_digest ~ '^[a-f0-9]{64}$'),
 kind TEXT NOT NULL CHECK(kind IN('account','email','phone')),
 claimed_at TEXT NOT NULL
);
CREATE FUNCTION protect_trial_claims() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Trial history is append-only'; END $$;
CREATE TRIGGER trial_claims_immutable BEFORE UPDATE OR DELETE ON trial_identity_claims
 FOR EACH ROW EXECUTE FUNCTION protect_trial_claims();
ALTER TABLE farms ADD COLUMN operational_data_deleted_at TEXT;
CREATE TABLE subscription_checkout_intents (
 id TEXT PRIMARY KEY, farm_id TEXT NOT NULL REFERENCES farms(id),
 owner_user_id TEXT NOT NULL REFERENCES users(id), subscription_id TEXT NOT NULL REFERENCES subscriptions(id),
 request_fingerprint TEXT NOT NULL, catalog_version TEXT NOT NULL, previous_ends_at TEXT NOT NULL,
 quote_json TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'awaiting_payment_connection'
 CHECK(state IN('awaiting_payment_connection','superseded')),
 created_at TEXT NOT NULL
);
CREATE INDEX subscription_intents_owner ON subscription_checkout_intents(farm_id,owner_user_id,created_at);
CREATE UNIQUE INDEX one_pending_checkout ON subscription_checkout_intents(farm_id) WHERE state='awaiting_payment_connection';
