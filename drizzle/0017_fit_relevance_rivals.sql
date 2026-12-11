CREATE TABLE "alerts_sent" (
	"key" text PRIMARY KEY NOT NULL,
	"text" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "category_scale" (
	"country" text NOT NULL,
	"genre_id" integer NOT NULL,
	"snapshot_date" date NOT NULL,
	"grossing_10" integer,
	"grossing_50" integer,
	"grossing_100" integer,
	"paid_10" integer,
	"paid_50" integer,
	CONSTRAINT "category_scale_country_genre_id_pk" PRIMARY KEY("country","genre_id")
);
--> statement-breakpoint
ALTER TABLE "digests" ADD COLUMN "rivals" jsonb;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "fit" jsonb;--> statement-breakpoint
ALTER TABLE "opportunity_markets" ADD COLUMN "candidates" jsonb;--> statement-breakpoint
ALTER TABLE "opportunity_markets" ADD COLUMN "relevance" jsonb;