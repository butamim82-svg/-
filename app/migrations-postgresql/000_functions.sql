CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;
CREATE OR REPLACE FUNCTION json_valid(doc text) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN PERFORM doc::jsonb;RETURN true;EXCEPTION WHEN invalid_text_representation THEN RETURN false;END $$;
CREATE OR REPLACE FUNCTION json_path(path text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
 SELECT string_to_array(regexp_replace(path,'^\$\.',''),'.') $$;
CREATE OR REPLACE FUNCTION json_extract_text(doc text,path text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT doc::jsonb #>> json_path(path) $$;
CREATE OR REPLACE FUNCTION json_extract_number(doc text,path text) RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE jsonb_typeof(doc::jsonb #> json_path(path))
 WHEN 'number' THEN (doc::jsonb #>> json_path(path))::numeric
 WHEN 'boolean' THEN CASE WHEN (doc::jsonb #>> json_path(path))::boolean THEN 1 ELSE 0 END ELSE NULL END $$;
CREATE OR REPLACE FUNCTION json_type(doc text,path text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE jsonb_typeof(doc::jsonb #> json_path(path)) WHEN 'number' THEN
 CASE WHEN (doc::jsonb #>> json_path(path)) ~ '^-?[0-9]+$' THEN 'integer' ELSE 'real' END
 WHEN 'boolean' THEN doc::jsonb #>> json_path(path) WHEN 'string' THEN 'text' ELSE jsonb_typeof(doc::jsonb #> json_path(path)) END $$;
CREATE OR REPLACE FUNCTION json_each(doc text) RETURNS TABLE(value text) LANGUAGE sql IMMUTABLE AS $$
 SELECT jsonb_array_elements_text(doc::jsonb) $$;
CREATE OR REPLACE FUNCTION json_text(doc text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT (doc::jsonb)::text $$;
CREATE OR REPLACE FUNCTION json_set(doc text,path text,value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT jsonb_set(doc::jsonb,json_path(path),COALESCE(value::jsonb,'null'::jsonb),true)::text $$;
CREATE OR REPLACE FUNCTION json_remove(doc text,path text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT (doc::jsonb #- json_path(path))::text $$;
CREATE OR REPLACE FUNCTION pg_date(value text,modifier text DEFAULT NULL,modifier2 text DEFAULT NULL) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT to_char((CASE WHEN value='now' THEN current_timestamp ELSE value::timestamptz END)+COALESCE(modifier::interval,interval '0')+COALESCE(modifier2::interval,interval '0'),'YYYY-MM-DD') $$;
CREATE OR REPLACE FUNCTION pg_strftime(format text,value text,modifier text DEFAULT NULL) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT to_char((CASE WHEN value='now' THEN current_timestamp ELSE value::timestamptz END)+COALESCE(modifier::interval,interval '0'),
 replace(replace(replace(replace(replace(replace(replace(replace(format,'T','"T"'),'Z','"Z"'),'%Y','YYYY'),'%m','MM'),'%d','DD'),'%H','HH24'),'%M','MI'),'%f','SS.MS')) $$;
