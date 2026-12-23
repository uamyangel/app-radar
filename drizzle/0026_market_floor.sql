ALTER TABLE "app_money" ALTER COLUMN "best_rank" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app_money" ADD COLUMN "paid_rank" integer;--> statement-breakpoint
ALTER TABLE "app_money" ADD COLUMN "floor" integer DEFAULT 0 NOT NULL;