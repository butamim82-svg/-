ALTER TABLE farm_scheduled_tasks DROP CONSTRAINT IF EXISTS farm_scheduled_tasks_source_check;
ALTER TABLE farm_scheduled_tasks ADD CONSTRAINT farm_scheduled_tasks_source_check
  CHECK (source IN ('cleaning', 'feeding', 'hoof_trimming', 'shearing'));
