ALTER TABLE feed_items ADD COLUMN crude_protein_percent DOUBLE PRECISION
  CHECK (crude_protein_percent BETWEEN 0 AND 100);
