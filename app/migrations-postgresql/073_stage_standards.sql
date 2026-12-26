CREATE TABLE farm_stage_standard_revisions (
 farm_id TEXT NOT NULL REFERENCES farms(id),version BIGINT NOT NULL CHECK(version>0),
 overrides_json TEXT NOT NULL,changed_by TEXT NOT NULL REFERENCES users(id),changed_at TEXT NOT NULL,
 PRIMARY KEY(farm_id,version)
);
CREATE TABLE farm_stage_reviews (
 id TEXT PRIMARY KEY,farm_id TEXT NOT NULL REFERENCES farms(id),animal_id TEXT NOT NULL REFERENCES animals(id),site_id TEXT NOT NULL REFERENCES sites(id),
 rule_code TEXT NOT NULL CHECK(rule_code IN('breeding_readiness','female_productive_age','heifer_preparation','sire_preparation')),
 context_id TEXT NOT NULL DEFAULT '',due_on TEXT NOT NULL,window_end TEXT,
 standard_json TEXT NOT NULL,standard_fingerprint TEXT NOT NULL,version BIGINT NOT NULL DEFAULT 1,
 state TEXT NOT NULL CHECK(state IN('open','acknowledged','withdrawn')),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
 reviewed_by TEXT REFERENCES farm_memberships(id),reviewed_at TEXT,
 UNIQUE(farm_id,animal_id,rule_code,context_id)
);
CREATE INDEX farm_stage_reviews_open ON farm_stage_reviews(farm_id,state,due_on);
