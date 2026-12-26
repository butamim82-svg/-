CREATE TABLE IF NOT EXISTS farm_sale_readiness_revisions (
  farm_id TEXT NOT NULL REFERENCES farms(id),
  version BIGINT NOT NULL CHECK (version > 0),
  targets JSONB NOT NULL CHECK (jsonb_typeof(targets) = 'object'),
  changed_by TEXT NOT NULL REFERENCES users(id),
  changed_at TEXT NOT NULL,
  PRIMARY KEY (farm_id, version)
);
