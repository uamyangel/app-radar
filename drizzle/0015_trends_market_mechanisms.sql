CREATE TABLE "app_store_changes" (
	"app_id" bigint NOT NULL,
	"country" text NOT NULL,
	"seen_on" date NOT NULL,
	"subtitle" text,
	"iap" jsonb,
	"price" numeric(10, 2),
	CONSTRAINT "app_store_changes_app_id_country_seen_on_pk" PRIMARY KEY("app_id","country","seen_on")
);
--> statement-breakpoint
CREATE TABLE "digests" (
	"week_start" date PRIMARY KEY NOT NULL,
	"lead" text NOT NULL,
	"stats" jsonb NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"emailed_at" timestamp with time zone,
	"notified_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "mechanisms" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"built_on" date NOT NULL,
	"rank" integer NOT NULL,
	"name" text NOT NULL,
	"summary" text NOT NULL,
	"borrow" text NOT NULL,
	"bias" text,
	"opportunity_ids" bigint[] NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "opportunity_daily" (
	"opportunity_id" bigint NOT NULL,
	"country" text NOT NULL,
	"snapshot_date" date NOT NULL,
	"apps" integer NOT NULL,
	"on_chart" integer NOT NULL,
	"best_rank" integer,
	"best_chart" text,
	"paid_best" integer,
	"grossing_best" integer,
	"ratings" integer,
	CONSTRAINT "opportunity_daily_opportunity_id_country_snapshot_date_pk" PRIMARY KEY("opportunity_id","country","snapshot_date")
);
--> statement-breakpoint
CREATE TABLE "opportunity_markets" (
	"opportunity_id" bigint NOT NULL,
	"country" text NOT NULL,
	"checked_on" date NOT NULL,
	"terms" text[] NOT NULL,
	"total" integer NOT NULL,
	"new_12m" integer NOT NULL,
	"new_12m_100" integer NOT NULL,
	"new_12m_1000" integer NOT NULL,
	"paid" integer NOT NULL,
	"top" jsonb NOT NULL,
	"winners" jsonb NOT NULL,
	CONSTRAINT "opportunity_markets_opportunity_id_country_checked_on_pk" PRIMARY KEY("opportunity_id","country","checked_on")
);
--> statement-breakpoint
ALTER TABLE "apps" ADD COLUMN "subtitle" text;--> statement-breakpoint
ALTER TABLE "apps" ADD COLUMN "iap" jsonb;--> statement-breakpoint
ALTER TABLE "apps" ADD COLUMN "store_checked_on" date;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "search_terms" jsonb;--> statement-breakpoint
ALTER TABLE "opportunity_events" ADD COLUMN "first_verdict" text;--> statement-breakpoint
-- 已有事件的首次结论取当前卡片的结论：到 2026-12-11 还没有一次复核，卡片没看到过复核结果
UPDATE "opportunity_events" e SET "first_verdict" = o."card"->>'verdict' FROM "opportunities" o WHERE e."opportunity_id" = o."id" AND o."card" IS NOT NULL;
