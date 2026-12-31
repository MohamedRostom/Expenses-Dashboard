-- Every dashboard widget on for everyone by default (Rostom, 2026-12-30). Stocks is on since 0021.
-- Upsert like 0014, so fresh and existing databases both end up on; per-user overrides in
-- user_flags still win.
INSERT INTO "flags" ("key", "description", "default_on") VALUES
  ('widgets.currency', 'Currency dashboard widget', true),
  ('widgets.weather', 'Weather dashboard widget', true),
  ('widgets.sunrise', 'Sunrise and sunset dashboard widget', true),
  ('widgets.spend_pace', 'Spend pace dashboard widget', true),
  ('widgets.fixed_costs', 'Fixed costs remaining dashboard widget', true)
ON CONFLICT ("key") DO UPDATE SET "default_on" = true;
