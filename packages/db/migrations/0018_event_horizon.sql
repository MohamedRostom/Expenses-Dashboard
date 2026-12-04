-- The CHECK list must equal MOTION_PRESET_IDS in packages/contracts/src/motion.ts.
ALTER TABLE "users" DROP CONSTRAINT "users_motion_preset_check";--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_motion_preset_check" CHECK ("motion_preset" IN ('none', 'aurora', 'grid', 'particles', 'grain', 'event-horizon'));--> statement-breakpoint
INSERT INTO "flags" ("key", "description", "default_on") VALUES ('appearance.event_horizon', 'Event horizon background preset (spec 007)', false) ON CONFLICT ("key") DO NOTHING;
