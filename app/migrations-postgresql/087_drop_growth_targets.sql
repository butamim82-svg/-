DROP TABLE IF EXISTS growth_target_revisions;
DROP TABLE IF EXISTS platform_growth_target_revisions;
DELETE FROM platform_control_revisions WHERE group_code = 'growth_targets';
DELETE FROM platform_settings WHERE key = 'growth_targets';
