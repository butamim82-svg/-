ALTER TABLE platform_admin_accounts DROP CONSTRAINT platform_admin_accounts_role_check;
ALTER TABLE platform_admin_accounts ADD COLUMN country_code TEXT;
ALTER TABLE platform_admin_accounts ADD CONSTRAINT platform_admin_accounts_role_check
 CHECK(role IN ('owner','manager','support_development','country_manager'));
ALTER TABLE platform_admin_accounts ADD CONSTRAINT platform_admin_accounts_country_scope
 CHECK((role='country_manager' AND country_code IS NOT NULL AND country_code ~ '^[A-Z]{2}$') OR (role<>'country_manager' AND country_code IS NULL));

ALTER TABLE platform_team_invitations DROP CONSTRAINT platform_team_invitations_role_check;
ALTER TABLE platform_team_invitations ADD COLUMN country_code TEXT;
ALTER TABLE platform_team_invitations ADD CONSTRAINT platform_team_invitations_role_check
 CHECK(role IN ('manager','support_development','country_manager'));
ALTER TABLE platform_team_invitations ADD CONSTRAINT platform_team_invitations_country_scope
 CHECK((role='country_manager' AND country_code IS NOT NULL AND country_code ~ '^[A-Z]{2}$') OR (role<>'country_manager' AND country_code IS NULL));

-- Scope is recorded at the time of the event, never inferred from an actor's
-- later assignment. Old events without a provable scope stay platform-only.
ALTER TABLE platform_admin_audit ADD COLUMN country_code TEXT;
UPDATE platform_admin_audit a SET country_code=f.country_code FROM farms f WHERE a.target=f.id;
CREATE INDEX platform_audit_country_date ON platform_admin_audit(country_code,occurred_at DESC);
CREATE INDEX platform_farms_country ON farms(country_code,record_order);
