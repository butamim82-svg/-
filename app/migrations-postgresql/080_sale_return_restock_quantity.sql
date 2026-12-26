ALTER TABLE farm_sale_return_lines ADD COLUMN restocked_quantity_milli BIGINT
  CHECK (restocked_quantity_milli BETWEEN 0 AND quantity_milli);
