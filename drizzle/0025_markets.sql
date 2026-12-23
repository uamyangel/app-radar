CREATE TABLE "app_markets" (
	"app_id" bigint PRIMARY KEY NOT NULL,
	"market_id" bigint NOT NULL,
	"second_id" bigint,
	"brand" text,
	"about" text,
	"described_at" timestamp with time zone,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"labeled_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_money" (
	"app_id" bigint NOT NULL,
	"country" text NOT NULL,
	"genre_id" integer NOT NULL,
	"usd" integer NOT NULL,
	"usd_30" integer NOT NULL,
	"usd_prev" integer,
	"rank" integer,
	"best_rank" integer NOT NULL,
	"days" integer NOT NULL,
	"first_on" date NOT NULL,
	"last_on" date NOT NULL,
	"released" date,
	"newcomer" boolean NOT NULL,
	"series" integer[] NOT NULL,
	"seen" boolean[] NOT NULL,
	"as_of" date NOT NULL,
	CONSTRAINT "app_money_app_id_country_pk" PRIMARY KEY("app_id","country")
);
--> statement-breakpoint
CREATE TABLE "market_briefs" (
	"market_id" bigint PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"brief" jsonb NOT NULL,
	"basis" jsonb NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_marks" (
	"market_id" bigint PRIMARY KEY NOT NULL,
	"mark" text NOT NULL,
	"note" text,
	"email" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_stats" (
	"market_id" bigint PRIMARY KEY NOT NULL,
	"as_of" date NOT NULL,
	"data" jsonb NOT NULL,
	"computed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_supply" (
	"market_id" bigint NOT NULL,
	"country" text NOT NULL,
	"checked_on" date NOT NULL,
	"terms" text[] NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "market_supply_market_id_country_pk" PRIMARY KEY("market_id","country")
);
--> statement-breakpoint
CREATE TABLE "markets" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"description" text,
	"merged_into" bigint,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "app_markets_market_idx" ON "app_markets" USING btree ("market_id");--> statement-breakpoint
CREATE UNIQUE INDEX "markets_name_idx" ON "markets" USING btree ("name");