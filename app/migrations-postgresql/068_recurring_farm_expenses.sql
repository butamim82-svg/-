ALTER TABLE farm_expenses
  ADD COLUMN recurrence TEXT NOT NULL DEFAULT 'once' CHECK (recurrence IN ('once','monthly','yearly')),
  ADD COLUMN ends_on TEXT,
  ADD COLUMN stopped_on TEXT,
  ADD COLUMN stopped_at TEXT,
  ADD COLUMN stopped_by TEXT;

ALTER TABLE farm_expenses
  ADD CONSTRAINT farm_expense_recurrence_dates CHECK (
    (recurrence='once' AND ends_on IS NULL AND stopped_on IS NULL AND stopped_at IS NULL AND stopped_by IS NULL)
    OR (recurrence<>'once' AND (ends_on IS NULL OR ends_on>=paid_on)
      AND ((stopped_on IS NULL AND stopped_at IS NULL AND stopped_by IS NULL)
        OR (stopped_on IS NOT NULL AND stopped_at IS NOT NULL AND stopped_by IS NOT NULL)))
  ),
  ADD CONSTRAINT farm_expense_stopper_fk FOREIGN KEY (stopped_by,farm_id)
    REFERENCES farm_memberships(id,farm_id);

CREATE INDEX idx_recurring_farm_expenses ON farm_expenses(farm_id,site_id,paid_on)
  WHERE recurrence<>'once';
