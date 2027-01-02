-- The CHECK lists must equal the ids in packages/contracts/src/look.ts and motion.ts.
ALTER TABLE "users" ADD COLUMN "design" text DEFAULT 'glassy' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_design_check" CHECK ("design" IN ('glassy', 'departures', 'ledger', 'focus', 'mosaic', 'newspaper', 'terminal', 'receipt', 'poster', 'instruments', 'blocks', 'calendar', 'transit', 'blueprint', 'ticket', 'chalkboard'));--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "corners" text DEFAULT 'own' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_corners_check" CHECK ("corners" IN ('own', 'square', 'round'));--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "spacing" text DEFAULT 'comfortable' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_spacing_check" CHECK ("spacing" IN ('comfortable', 'compact'));--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_motion_preset_check";--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_motion_preset_check" CHECK ("motion_preset" IN ('none', 'aurora', 'grid', 'particles', 'grain', 'event-horizon', 'daylight', 'dunes', 'tide', 'city-lights', 'contours', 'drizzle'));--> statement-breakpoint
INSERT INTO "flags" ("key", "description", "default_on") VALUES ('appearance.looks', 'Selectable dashboard designs, backgrounds, corners and spacing', false) ON CONFLICT ("key") DO NOTHING;
