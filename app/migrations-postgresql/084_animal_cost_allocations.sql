-- Link an existing expense occurrence to its beneficiary snapshot without
-- creating another financial expense or redistributing historical allocations.
ALTER TABLE farm_expenses ADD CONSTRAINT farm_expenses_animal_cost_scope_key
  UNIQUE (id, farm_id, site_id);

CREATE TABLE farm_animal_cost_groups (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL,
  site_id TEXT NOT NULL,
  expense_id TEXT NOT NULL,
  expense_on TEXT NOT NULL,
  kind TEXT NOT NULL REFERENCES farm_expense_categories(code),
  total_fils BIGINT NOT NULL CHECK (total_fils > 0),
  member_count BIGINT NOT NULL CHECK (member_count BETWEEN 1 AND 5000),
  allocation_basis TEXT NOT NULL CHECK (allocation_basis IN ('once', 'daily')),
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  UNIQUE (expense_id, expense_on),
  UNIQUE (id, farm_id),
  CHECK (period_from = expense_on AND period_from <= period_to),
  CHECK (allocation_basis <> 'once' OR period_from = period_to),
  FOREIGN KEY (expense_id, farm_id, site_id) REFERENCES farm_expenses(id, farm_id, site_id),
  FOREIGN KEY (site_id, farm_id) REFERENCES sites(id, farm_id),
  FOREIGN KEY (actor_id, farm_id) REFERENCES farm_memberships(id, farm_id)
);

CREATE TABLE farm_animal_cost_allocations (
  group_id TEXT NOT NULL,
  farm_id TEXT NOT NULL,
  animal_id TEXT NOT NULL,
  animal_code TEXT NOT NULL,
  amount_fils BIGINT NOT NULL CHECK (amount_fils >= 0),
  PRIMARY KEY (group_id, animal_id),
  FOREIGN KEY (group_id, farm_id) REFERENCES farm_animal_cost_groups(id, farm_id),
  FOREIGN KEY (animal_id, farm_id) REFERENCES animals(id, farm_id)
);

CREATE INDEX farm_animal_cost_groups_scope_date ON farm_animal_cost_groups(farm_id, site_id, expense_on);
CREATE INDEX farm_animal_cost_allocations_animal ON farm_animal_cost_allocations(farm_id, animal_id, group_id);
