ALTER TABLE platform_support_cases ADD COLUMN request_type TEXT DEFAULT 'technical';
UPDATE platform_support_cases SET request_type=NULL WHERE kind='incident';
ALTER TABLE platform_support_cases ALTER COLUMN request_type DROP DEFAULT;
ALTER TABLE platform_support_cases ADD CONSTRAINT support_request_type CHECK(
 (kind='farm' AND request_type IS NOT NULL AND request_type IN ('question','suggestion','technical','opening_data'))
 OR (kind='incident' AND request_type IS NULL)
);
CREATE INDEX support_cases_request_type ON platform_support_cases(request_type,state,updated_at) WHERE kind='farm';
