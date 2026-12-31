-- Rain and UV, Countdown and World clock, on for everyone like the other widgets (Rostom,
-- 2026-12-30). Upsert like 0027; per-user overrides in user_flags still win.
INSERT INTO "flags" ("key", "description", "default_on") VALUES
  ('widgets.rain_uv', 'Rain and UV dashboard widget', true),
  ('widgets.countdown', 'Countdown dashboard widget', true),
  ('widgets.world_clock', 'World clock dashboard widget', true)
ON CONFLICT ("key") DO UPDATE SET "default_on" = true;
