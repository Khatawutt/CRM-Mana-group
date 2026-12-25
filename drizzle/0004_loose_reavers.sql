CREATE TABLE "kds_queue_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_type" text NOT NULL,
	"source" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"payload_hash" text NOT NULL,
	"branch_id" integer NOT NULL,
	"external_id" text,
	"display_name" text NOT NULL,
	"room" text,
	"party_size" integer,
	"pickup_date" date,
	"pickup_slot" text,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"payment_status" text,
	"requested_at" timestamp with time zone NOT NULL,
	"note" text,
	"status" text DEFAULT 'new' NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "kds_queue_events" ADD CONSTRAINT "kds_queue_events_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "kds_queue_events_source_idempotency_uq" ON "kds_queue_events" USING btree ("source","idempotency_key");--> statement-breakpoint
CREATE INDEX "kds_queue_events_branch_status_created_idx" ON "kds_queue_events" USING btree ("branch_id","status","created_at");