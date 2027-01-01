-- Selectable looks on for everyone by default (Rostom, 2027-01-01). Upsert like 0014, so databases
-- that already ran 0031 and fresh ones both end up on; per-user overrides in user_flags still win.
INSERT INTO "flags" ("key", "description", "default_on") VALUES
  ('appearance.looks', 'Selectable dashboard designs, backgrounds, corners and spacing', true)
ON CONFLICT ("key") DO UPDATE SET "default_on" = true;
