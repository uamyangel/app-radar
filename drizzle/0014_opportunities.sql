CREATE TABLE "opportunities" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"card" jsonb,
	"card_version" text,
	"card_events" bigint[],
	"card_provider" text,
	"card_model" text,
	"card_at" timestamp with time zone,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "opportunity_feedback" (
	"opportunity_id" bigint PRIMARY KEY NOT NULL,
	"verdict" text NOT NULL,
	"note" text,
	"card_verdict" text,
	"email" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "opportunity_events" ADD COLUMN "opportunity_id" bigint;--> statement-breakpoint
CREATE INDEX "opportunity_events_opp_idx" ON "opportunity_events" USING btree ("opportunity_id");--> statement-breakpoint
-- 网站的只读账号读两张新表，写入账号读写 opportunity_feedback；账号不存在（新库）时跳过
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_radar_ro') THEN
    GRANT SELECT ON "opportunities", "opportunity_feedback" TO app_radar_ro;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_radar_feedback') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "opportunity_feedback" TO app_radar_feedback;
  END IF;
END $$;
