-- 有人工标注的旧表（对需求、机会的评价）和它们指向的机会，挪到 archive，不删
CREATE SCHEMA IF NOT EXISTS "archive";--> statement-breakpoint
ALTER TABLE "feedback" SET SCHEMA "archive";--> statement-breakpoint
ALTER TABLE "event_feedback" SET SCHEMA "archive";--> statement-breakpoint
ALTER TABLE "opportunity_feedback" SET SCHEMA "archive";--> statement-breakpoint
ALTER TABLE "opportunities" SET SCHEMA "archive";--> statement-breakpoint
ALTER TABLE "opportunity_events" SET SCHEMA "archive";--> statement-breakpoint
-- 其余的旧表：需求、场景、机会卡片、市场信号、DeepSeek 写的摘要
DROP TABLE "app_scenes";--> statement-breakpoint
DROP TABLE "app_signals";--> statement-breakpoint
DROP TABLE "app_summaries";--> statement-breakpoint
DROP TABLE "category_briefs";--> statement-breakpoint
DROP TABLE "category_scale";--> statement-breakpoint
DROP TABLE "mechanisms";--> statement-breakpoint
DROP TABLE "need_metrics";--> statement-breakpoint
DROP TABLE "needs";--> statement-breakpoint
DROP TABLE "opportunity_cards";--> statement-breakpoint
DROP TABLE "opportunity_daily";--> statement-breakpoint
DROP TABLE "opportunity_markets";--> statement-breakpoint
DROP TABLE "review_extractions";--> statement-breakpoint
DROP TABLE "review_statements";--> statement-breakpoint
DROP TABLE "scenes";--> statement-breakpoint
DROP TABLE "seen";--> statement-breakpoint
DROP INDEX "reviews_country_rating_idx";--> statement-breakpoint
DROP INDEX "reviews_unclassified_idx";--> statement-breakpoint
ALTER TABLE "digests" DROP COLUMN "rivals", DROP COLUMN "top_notes";--> statement-breakpoint
ALTER TABLE "review_crawl_state" DROP COLUMN "last_source", DROP COLUMN "last_fetched";--> statement-breakpoint
ALTER TABLE "reviews" DROP COLUMN "app_version", DROP COLUMN "vote_sum", DROP COLUMN "vote_count", DROP COLUMN "source", DROP COLUMN "title_zh", DROP COLUMN "content_zh", DROP COLUMN "translated_at", DROP COLUMN "topics", DROP COLUMN "gist", DROP COLUMN "classified_at";--> statement-breakpoint
DELETE FROM "insight_cache" WHERE "key" LIKE 'priority%' OR "key" = 'scorecard';
