ALTER TABLE "widgets" ADD COLUMN "month_position" integer;--> statement-breakpoint
UPDATE "widgets" SET "month_position" = "position";--> statement-breakpoint
-- Hand-written (drizzle can't generate DEFERRABLE), like widgets_user_id_position_unique in 0010.
ALTER TABLE "widgets" ADD CONSTRAINT "widgets_user_id_month_position_unique" UNIQUE ("user_id","month_position") DEFERRABLE INITIALLY DEFERRED;
