CREATE TABLE IF NOT EXISTS farm_seasonal_care_completions (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  species TEXT NOT NULL,
  task_type TEXT NOT NULL CHECK (task_type IN ('hoof_trimming', 'shearing')),
  period_ym TEXT NOT NULL,
  completed_by_user_id TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  notes TEXT,
  UNIQUE (farm_id, species, task_type, period_ym)
);

CREATE INDEX IF NOT EXISTS idx_farm_seasonal_care_completions_farm_period
  ON farm_seasonal_care_completions (farm_id, period_ym);
