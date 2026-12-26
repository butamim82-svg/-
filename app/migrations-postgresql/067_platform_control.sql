ALTER TABLE platform_team_requests DROP CONSTRAINT platform_team_requests_kind_check;
ALTER TABLE platform_team_requests ADD CONSTRAINT platform_team_requests_kind_check CHECK(kind IN ('invite','profile','status','revoke_invite','resend_invite','mail_profile','mail_sender','mail_check','mail_test','mail_retry','service_config','service_test'));
CREATE TABLE platform_service_settings (
 service TEXT PRIMARY KEY,provider TEXT NOT NULL,environment TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN(0,1)),
 settings_json TEXT NOT NULL,secrets_encrypted TEXT,version BIGINT NOT NULL,changed_by TEXT NOT NULL REFERENCES platform_admin_accounts(id),updated_at TEXT NOT NULL,
 tested_version BIGINT,test_state TEXT,tested_at TEXT
);
CREATE TABLE platform_service_checks (
 id TEXT PRIMARY KEY,request_id TEXT NOT NULL UNIQUE REFERENCES platform_team_requests(id),service TEXT NOT NULL,settings_version BIGINT NOT NULL,
 maker_id TEXT NOT NULL REFERENCES platform_admin_accounts(id),maker_version BIGINT NOT NULL,reviewer_id TEXT NOT NULL REFERENCES platform_admin_accounts(id),reviewer_version BIGINT NOT NULL,
 state TEXT NOT NULL CHECK(state IN('queued','running','ok','failed','unavailable')),created_at TEXT NOT NULL,started_at TEXT,finished_at TEXT,result_json TEXT,error_code TEXT
);
CREATE TABLE platform_control_revisions (
 group_code TEXT NOT NULL,version BIGINT NOT NULL,value_json TEXT NOT NULL,reason TEXT NOT NULL,actor_id TEXT NOT NULL REFERENCES platform_admin_accounts(id),created_at TEXT NOT NULL,
 PRIMARY KEY(group_code,version)
);
CREATE TABLE platform_content_versions (
 id TEXT PRIMARY KEY,code TEXT NOT NULL,version BIGINT NOT NULL,language TEXT NOT NULL CHECK(language IN('ar','en')),title TEXT NOT NULL,body TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN('draft','published','archived')),previous_published TEXT,actor_id TEXT NOT NULL REFERENCES platform_admin_accounts(id),created_at TEXT NOT NULL,published_at TEXT,
 UNIQUE(code,language,version)
);
CREATE UNIQUE INDEX platform_content_current ON platform_content_versions(code,language) WHERE state='published';
CREATE TABLE platform_cost_entries (
 id TEXT PRIMARY KEY,service TEXT NOT NULL,label TEXT NOT NULL,amount_fils BIGINT NOT NULL CHECK(amount_fils>=0),period_start TEXT NOT NULL,period_end TEXT NOT NULL,
 invoice_reference TEXT NOT NULL,version BIGINT NOT NULL DEFAULT 1,actor_id TEXT NOT NULL REFERENCES platform_admin_accounts(id),created_at TEXT NOT NULL
);
CREATE TABLE platform_audit_holds (
 audit_id TEXT PRIMARY KEY REFERENCES platform_admin_audit(id) ON DELETE CASCADE,reason TEXT NOT NULL,actor_id TEXT NOT NULL REFERENCES platform_admin_accounts(id),created_at TEXT NOT NULL,released_at TEXT
);
CREATE INDEX platform_checks_queue ON platform_service_checks(state,created_at);
CREATE INDEX platform_content_history ON platform_content_versions(code,language,version DESC);
CREATE INDEX platform_cost_period ON platform_cost_entries(period_start,period_end);
CREATE TABLE platform_service_usage (
 service TEXT NOT NULL,day TEXT NOT NULL,succeeded BIGINT NOT NULL DEFAULT 0,failed BIGINT NOT NULL DEFAULT 0,PRIMARY KEY(service,day)
);
CREATE TABLE platform_refund_cases (
 id TEXT PRIMARY KEY,payment_id TEXT NOT NULL REFERENCES platform_billing_payments(id),amount_fils BIGINT NOT NULL CHECK(amount_fils>0),reason_type TEXT NOT NULL CHECK(reason_type IN('financial_error','service_unavailable')),
 details TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN('review','approved','rejected')),version BIGINT NOT NULL DEFAULT 1,maker_id TEXT NOT NULL REFERENCES platform_admin_accounts(id),reviewer_id TEXT REFERENCES platform_admin_accounts(id),created_at TEXT NOT NULL,decided_at TEXT,decision_note TEXT
);
CREATE UNIQUE INDEX platform_refund_open ON platform_refund_cases(payment_id) WHERE state IN('review','approved');
