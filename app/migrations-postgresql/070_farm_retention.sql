ALTER TABLE platform_support_cases ADD COLUMN closed_at TEXT;
UPDATE platform_support_cases SET closed_at=updated_at WHERE state='closed';
CREATE FUNCTION set_support_retention_clock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.state<>'closed' THEN NEW.closed_at=NULL;
 ELSIF TG_OP='INSERT' THEN NEW.closed_at=NEW.updated_at;
 ELSIF OLD.state<>'closed' THEN NEW.closed_at=NEW.updated_at;
 ELSE NEW.closed_at=OLD.closed_at; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER support_retention_clock BEFORE INSERT OR UPDATE ON platform_support_cases FOR EACH ROW EXECUTE FUNCTION set_support_retention_clock();

CREATE TABLE retention_candidates (
 id TEXT PRIMARY KEY,farm_id TEXT NOT NULL REFERENCES farms(id),source TEXT NOT NULL,source_id TEXT NOT NULL,
 group_code TEXT NOT NULL CHECK(group_code IN('tasks','animals','transactions','support')),site_id TEXT REFERENCES sites(id),label TEXT NOT NULL,cause TEXT NOT NULL CHECK(cause IN('periodic','expiry')),
 policy_version TEXT NOT NULL,basis_at TEXT,natural_due_at TEXT,scheduled_due_at TEXT,source_fingerprint TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN('eligible','held','withdrawn')),reasons_json TEXT NOT NULL,preserved_json TEXT NOT NULL,
 first_listed_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,UNIQUE(farm_id,source,source_id)
);
CREATE INDEX retention_candidates_due ON retention_candidates(farm_id,status,scheduled_due_at);
CREATE TABLE farm_expiry_notices (
 id TEXT PRIMARY KEY,farm_id TEXT NOT NULL REFERENCES farms(id),subscription_id TEXT NOT NULL REFERENCES subscriptions(id),owner_user_id TEXT NOT NULL REFERENCES users(id),
 policy_version TEXT NOT NULL,ends_at TEXT NOT NULL,scheduled_due_at TEXT NOT NULL,stage BIGINT NOT NULL CHECK(stage IN(0,7)),
 state TEXT NOT NULL DEFAULT 'active' CHECK(state IN('active','withdrawn')),
 payload_json TEXT NOT NULL,email_state TEXT NOT NULL DEFAULT 'deferred_domain' CHECK(email_state='deferred_domain'),created_at TEXT NOT NULL,
 UNIQUE(subscription_id,ends_at,owner_user_id,policy_version,stage)
);
CREATE INDEX expiry_notices_owner ON farm_expiry_notices(farm_id,owner_user_id,state,scheduled_due_at);
CREATE TABLE retention_holds (
 id TEXT PRIMARY KEY,farm_id TEXT NOT NULL REFERENCES farms(id),candidate_id TEXT NOT NULL REFERENCES retention_candidates(id),
 reason TEXT NOT NULL,created_by TEXT NOT NULL REFERENCES users(id),created_at TEXT NOT NULL,released_at TEXT,released_by TEXT REFERENCES users(id)
);
CREATE UNIQUE INDEX retention_hold_active ON retention_holds(candidate_id) WHERE released_at IS NULL;
CREATE TABLE retention_country_reviews (
 country_code TEXT NOT NULL,version BIGINT NOT NULL,transaction_years BIGINT NOT NULL CHECK(transaction_years BETWEEN 5 AND 100),
 reason TEXT NOT NULL,approved_by TEXT NOT NULL REFERENCES platform_admin_accounts(id),approved_at TEXT NOT NULL,
 PRIMARY KEY(country_code,version)
);
CREATE TABLE retention_scan_status (
 farm_id TEXT PRIMARY KEY REFERENCES farms(id),checked_at TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN('ok','awaiting_consent','subscription_inactive')),
 policy_version TEXT NOT NULL
);
CREATE FUNCTION protect_retention_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'retention_history_immutable'; END $$;
CREATE TRIGGER retention_country_review_immutable BEFORE UPDATE OR DELETE ON retention_country_reviews FOR EACH ROW EXECUTE FUNCTION protect_retention_history();
