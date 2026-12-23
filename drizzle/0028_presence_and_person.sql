CREATE TABLE "store_presence" (
	"app_id" bigint NOT NULL,
	"country" text NOT NULL,
	"alive" boolean NOT NULL,
	"checked_on" date NOT NULL,
	"gone_on" date,
	CONSTRAINT "store_presence_app_id_country_pk" PRIMARY KEY("app_id","country")
);
--> statement-breakpoint
ALTER TABLE "developers" ADD COLUMN "person" boolean;