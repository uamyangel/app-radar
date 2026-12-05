CREATE TABLE "app_versions" (
	"app_id" bigint NOT NULL,
	"country" text NOT NULL,
	"version" text NOT NULL,
	"version_date" timestamp with time zone,
	"release_notes" text,
	"first_seen" date NOT NULL,
	CONSTRAINT "app_versions_app_id_country_version_pk" PRIMARY KEY("app_id","country","version")
);
--> statement-breakpoint
CREATE TABLE "event_feedback" (
	"event_id" bigint PRIMARY KEY NOT NULL,
	"verdict" text NOT NULL,
	"note" text,
	"card_verdict" text,
	"email" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
-- 版本历史从现有的当前版本开始
INSERT INTO "app_versions" ("app_id", "country", "version", "version_date", "release_notes", "first_seen")
SELECT "app_id", "country", "version", "version_date", "release_notes", ("updated_at" AT TIME ZONE 'Asia/Shanghai')::date
FROM "apps" WHERE "version" IS NOT NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- 网站的只读账号读两张新表，写入账号读写 event_feedback；账号不存在（新库）时跳过
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_radar_ro') THEN
    GRANT SELECT ON "app_versions", "event_feedback" TO app_radar_ro;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_radar_feedback') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "event_feedback" TO app_radar_feedback;
  END IF;
END $$;
