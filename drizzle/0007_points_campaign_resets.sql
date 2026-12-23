CREATE TABLE IF NOT EXISTS "points_campaign_resets" (
	"campaign_key" text PRIMARY KEY NOT NULL,
	"cutoff_at" timestamp with time zone NOT NULL,
	"trigger_source" text NOT NULL,
	"reset_members_count" integer DEFAULT 0 NOT NULL,
	"total_points_cleared" integer DEFAULT 0 NOT NULL,
	"rejected_requests_count" integer DEFAULT 0 NOT NULL,
	"triggered_by_id" integer,
	"executed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "points_campaign_resets" ADD CONSTRAINT "points_campaign_resets_triggered_by_id_users_id_fk" FOREIGN KEY ("triggered_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
UPDATE "rewards"
SET "valid_until" = '2027-12-31'
WHERE "code" IN ('R100', 'R200', 'R300', 'R400', 'R500')
  AND "valid_until" = '2026-12-31';
