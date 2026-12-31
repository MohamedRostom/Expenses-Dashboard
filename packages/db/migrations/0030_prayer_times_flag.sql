-- Prayer times, on for everyone like the other widgets (Rostom, 2026-12-30). Upsert like 0027;
-- per-user overrides in user_flags still win.
INSERT INTO "flags" ("key", "description", "default_on") VALUES
  ('widgets.prayer_times', 'Prayer times dashboard widget', true)
ON CONFLICT ("key") DO UPDATE SET "default_on" = true;
