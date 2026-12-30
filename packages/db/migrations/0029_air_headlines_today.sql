-- Air quality readings (docs/superpowers/specs/2026-12-30-air-quality-headlines-design.md): their own
-- table, as they refresh on a different clock from the weather. fetched_at stays NULL until a fetch
-- succeeds.
CREATE TABLE IF NOT EXISTS "air_readings" (
	"lat" numeric(5, 2) NOT NULL,
	"lon" numeric(5, 2) NOT NULL,
	"current" jsonb,
	"fetched_at" timestamp with time zone,
	"last_active_at" timestamp with time zone DEFAULT now() NOT NULL,
	"error" text,
	CONSTRAINT "air_readings_lat_lon_pk" PRIMARY KEY ("lat", "lon")
);--> statement-breakpoint
-- The two widgets and the Today page, on for everyone (Rostom, 2026-12-30). The panel provider
-- flags stay as they are; per-user overrides in user_flags still win.
INSERT INTO "flags" ("key", "description", "default_on") VALUES
  ('widgets.air_quality', 'Air quality dashboard widget', true),
  ('widgets.headlines', 'Top headlines dashboard widget', true),
  ('panels.today', 'Today page, Connections settings and their routes', true)
ON CONFLICT ("key") DO UPDATE SET "default_on" = true;
