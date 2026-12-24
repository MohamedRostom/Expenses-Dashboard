ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "news_topics" text[] NOT NULL DEFAULT '{money,business,world}';--> statement-breakpoint
INSERT INTO "flags" ("key", "description", "default_on") VALUES ('news', 'News tab (Guardian)', false)
ON CONFLICT ("key") DO NOTHING;
