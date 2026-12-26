ALTER TABLE production_products ADD COLUMN product_type TEXT;
ALTER TABLE production_products ADD CONSTRAINT production_products_type_check CHECK (product_type IN (
  'milk', 'cheese', 'laban', 'yogurt', 'labneh', 'ghee', 'butter', 'cream',
  'whole_carcass', 'half_carcass', 'quarter_carcass', 'bone_in_meat', 'boneless_meat',
  'fat', 'bones', 'liver', 'tripe', 'offal', 'compost'
));
ALTER TABLE production_products DROP CONSTRAINT production_products_species_check;
ALTER TABLE production_products ADD CONSTRAINT production_products_species_check
  CHECK (species IN ('sheep', 'goat', 'cattle', 'camel') OR (species = 'mixed' AND product_type IS NOT DISTINCT FROM 'compost'));

ALTER TABLE production_conversions DROP CONSTRAINT production_conversions_kind_check;
ALTER TABLE production_conversions DROP CONSTRAINT production_conversions_species_check;
ALTER TABLE production_conversions ADD CONSTRAINT production_conversions_kind_check CHECK (kind IN ('milk', 'slaughter', 'manure'));
ALTER TABLE production_conversions ADD CONSTRAINT production_conversions_species_check
  CHECK (species IN ('sheep', 'goat', 'cattle', 'camel') OR (kind = 'manure' AND species = 'mixed'));

ALTER TABLE manure_stock_movements ADD COLUMN conversion_id TEXT;
ALTER TABLE manure_stock_movements ADD CONSTRAINT manure_movements_conversion_fk
  FOREIGN KEY (conversion_id, farm_id) REFERENCES production_conversions(id, farm_id);
CREATE UNIQUE INDEX manure_movement_per_conversion_batch ON manure_stock_movements(conversion_id, collection_id)
  WHERE conversion_id IS NOT NULL;
