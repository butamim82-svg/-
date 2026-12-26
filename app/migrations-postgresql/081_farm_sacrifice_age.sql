CREATE TABLE farm_sacrifice_age_revisions (
  farm_id TEXT NOT NULL REFERENCES farms(id),
  version BIGINT NOT NULL CHECK (version > 0),
  thresholds JSONB NOT NULL CHECK (jsonb_typeof(thresholds) = 'object'),
  changed_by TEXT NOT NULL REFERENCES users(id),
  changed_at TEXT NOT NULL,
  PRIMARY KEY (farm_id, version)
);
