-- Spec 008 (ADR-0012): stock listings, daily closes and the search cache for the Stocks widget.
CREATE TABLE IF NOT EXISTS "stock_listings" (
	"id" text PRIMARY KEY NOT NULL,
	"ticker" text NOT NULL,
	"exchange" text NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"last_ok_at" timestamp with time zone,
	"gone_at" timestamp with time zone,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_listings_exchange_check" CHECK ("exchange" IN ('US', 'LSE')),
	CONSTRAINT "stock_listings_unit_check" CHECK ("unit" IN ('USD', 'GBP', 'GBX'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stock_closes" (
	"listing_id" text NOT NULL REFERENCES "stock_listings"("id") ON DELETE CASCADE,
	"trade_date" date NOT NULL,
	"close_units" bigint NOT NULL,
	CONSTRAINT "stock_closes_listing_id_trade_date_pk" PRIMARY KEY ("listing_id", "trade_date"),
	CONSTRAINT "stock_closes_close_units_check" CHECK ("close_units" > 0)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stock_search_cache" (
	"query" text PRIMARY KEY NOT NULL,
	"results" jsonb NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL
);--> statement-breakpoint

-- On for every user in every environment (Rostom, 2026-12-19, amending ADR-0012). Upsert like 0014;
-- per-user overrides in user_flags still win.
INSERT INTO "flags" ("key", "description", "default_on") VALUES
  ('widgets.stocks', 'Stocks widget (spec 008)', true)
ON CONFLICT ("key") DO UPDATE SET "default_on" = true;
