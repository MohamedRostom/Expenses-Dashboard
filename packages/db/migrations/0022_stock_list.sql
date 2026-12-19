-- Spec 008 Stocks tab: a person's own stock list, and the period they chose for it.
CREATE TABLE IF NOT EXISTS "stock_list_entries" (
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"listing_id" text NOT NULL REFERENCES "stock_listings"("id") ON DELETE CASCADE,
	"position" integer NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_list_entries_user_id_listing_id_pk" PRIMARY KEY ("user_id", "listing_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_list_entries_listing_idx" ON "stock_list_entries" ("listing_id");--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "stocks_period" text DEFAULT '1M' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "users" ADD CONSTRAINT "users_stocks_period_check" CHECK ("stocks_period" IN ('1W', '1M', '6M', '1Y'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
