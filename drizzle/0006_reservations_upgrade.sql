ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "external_code" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "time_slot" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "seating_zone" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "table_no" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "deposit_status" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "deposit_amount_satang" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "line_notified_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "reservations_branch_external_code_uq" ON "reservations" USING btree ("branch_id","external_code") WHERE "reservations"."external_code" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reservations_phone_status_idx" ON "reservations" USING btree ("phone","status");
