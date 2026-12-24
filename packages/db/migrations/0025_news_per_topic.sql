ALTER TABLE "users" ADD COLUMN "news_per_topic" smallint DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_news_per_topic_check" CHECK ("news_per_topic" BETWEEN 1 AND 10);
