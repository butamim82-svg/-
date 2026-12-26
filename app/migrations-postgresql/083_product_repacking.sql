ALTER TABLE production_product_movements DROP CONSTRAINT production_product_movements_kind_check;
ALTER TABLE production_product_movements ADD CONSTRAINT production_product_movements_kind_check
  CHECK (kind IN ('spoilage', 'use', 'repack'));

ALTER TABLE production_output_batches ADD COLUMN repacked_from_stock BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE production_output_corrections ADD COLUMN kind TEXT NOT NULL DEFAULT 'correction'
  CHECK (kind IN ('correction', 'repack'));
