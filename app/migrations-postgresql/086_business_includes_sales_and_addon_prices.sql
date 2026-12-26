-- Include POS & Billing (sales) inside the Business plan and update POS / extra outlet add-on prices.
UPDATE plan_versions
SET includes_sales = 1
WHERE code LIKE 'business%' OR name_ar = 'الأعمال';

WITH current_setting AS (
  SELECT value_json, updated_at
  FROM platform_settings
  WHERE key = 'subscription_catalog'
),
updated_setting AS (
  SELECT
    value_json AS before_json,
    jsonb_set(
      jsonb_set(
        value_json::jsonb,
        '{addons,sales,annualFils}',
        '29900'::jsonb,
        true
      ),
      '{addons,outlets,annualFils}',
      '19900'::jsonb,
      true
    )::text AS after_json,
    to_char(
      GREATEST(clock_timestamp() AT TIME ZONE 'UTC', updated_at::timestamptz AT TIME ZONE 'UTC' + interval '1 millisecond'),
      'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
    ) AS next_updated_at
  FROM current_setting
),
saved AS (
  UPDATE platform_settings
  SET value_json = (SELECT after_json FROM updated_setting),
      updated_at = (SELECT next_updated_at FROM updated_setting)
  WHERE key = 'subscription_catalog'
  RETURNING updated_at
)
INSERT INTO platform_catalog_history(revision, actor_id, reason, before_json, after_json, created_at)
SELECT
  u.next_updated_at,
  NULL,
  'تضمين نقطة البيع والفوترة ضمن باقة الأعمال، وتعديل سعر إضافة نقاط البيع إلى 299 درهم سنويًا والمنفذ الإضافي إلى 199 درهم سنويًا',
  u.before_json,
  u.after_json,
  u.next_updated_at
FROM updated_setting u
JOIN saved s ON s.updated_at = u.next_updated_at
ON CONFLICT (revision) DO NOTHING;
