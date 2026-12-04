-- Settings › Appearance panel opacity: 0 (no fill, no blur) to 100 (the glass as designed, the default).
ALTER TABLE "users" ADD COLUMN "panel_opacity" smallint DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_panel_opacity_check" CHECK ("panel_opacity" BETWEEN 0 AND 100);
