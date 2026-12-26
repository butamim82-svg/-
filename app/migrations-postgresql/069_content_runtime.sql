CREATE TABLE user_content_preferences (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 language TEXT NOT NULL CHECK(language IN('ar','en'))
);

CREATE TABLE platform_billing_documents (
 payment_id TEXT PRIMARY KEY REFERENCES platform_billing_payments(id),
 farm_id TEXT NOT NULL REFERENCES farms(id),
 language TEXT NOT NULL CHECK(language IN('ar','en')),
 document_json TEXT NOT NULL,
 created_at TEXT NOT NULL
);

CREATE TABLE supplier_content_preferences (
 supplier_id TEXT PRIMARY KEY REFERENCES suppliers(id) ON DELETE CASCADE,
 language TEXT NOT NULL CHECK(language IN('ar','en'))
);

CREATE FUNCTION protect_content_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Content versions are retained'; END IF;
 IF (NEW.id,NEW.code,NEW.version,NEW.language,NEW.title,NEW.body,NEW.previous_published,NEW.actor_id,NEW.created_at)
 IS DISTINCT FROM (OLD.id,OLD.code,OLD.version,OLD.language,OLD.title,OLD.body,OLD.previous_published,OLD.actor_id,OLD.created_at)
 THEN RAISE EXCEPTION 'Content version text is immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER content_version_immutable BEFORE UPDATE OR DELETE ON platform_content_versions FOR EACH ROW EXECUTE FUNCTION protect_content_version();
