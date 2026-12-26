ALTER TABLE retention_candidates ADD COLUMN purged_at TEXT;
ALTER TABLE animals ADD COLUMN retention_exit_at TEXT;
CREATE TABLE retention_execution_runs (
 id TEXT PRIMARY KEY,farm_id TEXT NOT NULL REFERENCES farms(id),cause TEXT NOT NULL CHECK(cause IN('periodic','expiry')),
 subscription_id TEXT NOT NULL REFERENCES subscriptions(id),previous_ends_at TEXT NOT NULL,policy_version TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN('completed','partial')),deleted_json TEXT NOT NULL,retained_rows BIGINT NOT NULL,completed_at TEXT NOT NULL
);
CREATE TABLE subscription_payment_confirmations (
 id TEXT PRIMARY KEY,intent_id TEXT NOT NULL UNIQUE REFERENCES subscription_checkout_intents(id),
 provider TEXT NOT NULL,provider_reference TEXT NOT NULL,amount_fils BIGINT NOT NULL CHECK(amount_fils>0),currency TEXT NOT NULL CHECK(currency='AED'),
 starts_at TEXT NOT NULL,ends_at TEXT NOT NULL,confirmed_at TEXT NOT NULL,
 tax_fils BIGINT NOT NULL DEFAULT 0 CHECK(tax_fils>=0),UNIQUE(provider,provider_reference)
);
CREATE TRIGGER subscription_confirmation_immutable BEFORE UPDATE OR DELETE ON subscription_payment_confirmations FOR EACH ROW EXECUTE FUNCTION protect_trial_claims();
CREATE TABLE subscription_reactivations (
 confirmation_id TEXT PRIMARY KEY REFERENCES subscription_payment_confirmations(id),
 previous_farm_id TEXT NOT NULL REFERENCES farms(id),farm_id TEXT NOT NULL REFERENCES farms(id),
 subscription_id TEXT NOT NULL REFERENCES subscriptions(id),activated_at TEXT NOT NULL
);
CREATE TRIGGER retention_execution_immutable BEFORE UPDATE OR DELETE ON retention_execution_runs FOR EACH ROW EXECUTE FUNCTION protect_retention_history();
CREATE TRIGGER subscription_reactivation_immutable BEFORE UPDATE OR DELETE ON subscription_reactivations FOR EACH ROW EXECUTE FUNCTION protect_retention_history();
