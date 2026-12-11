ALTER TABLE "opportunity_daily" ADD COLUMN "ratings_7d" integer;--> statement-breakpoint
ALTER TABLE "opportunity_events" ADD COLUMN "live" jsonb;