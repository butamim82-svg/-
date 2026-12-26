ALTER TABLE milkings DROP CONSTRAINT milkings_total_ml_check;
ALTER TABLE milkings ADD CONSTRAINT milkings_total_ml_check CHECK (total_ml >= 0);

ALTER TABLE milking_animals ADD COLUMN yield_ml BIGINT CHECK (yield_ml >= 0);
