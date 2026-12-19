CREATE TABLE "line_login_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"state_hmac" text NOT NULL,
	"nonce_hmac" text NOT NULL,
	"code_verifier_ciphertext" text NOT NULL,
	"intent" text NOT NULL,
	"customer_id" integer,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "line_login_transactions_state_hmac_unique" UNIQUE("state_hmac")
);
--> statement-breakpoint
CREATE TABLE "member_auth_rate_limits" (
	"key_hmac" text NOT NULL,
	"action" text NOT NULL,
	"window_started_at" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_otp_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"phone" text NOT NULL,
	"customer_id" integer,
	"purpose" text NOT NULL,
	"otp_hmac" text NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "line_login_transactions" ADD CONSTRAINT "line_login_transactions_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_otp_challenges" ADD CONSTRAINT "member_otp_challenges_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "line_login_transactions_expiry_idx" ON "line_login_transactions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "member_auth_rate_limits_key_action_window_uq" ON "member_auth_rate_limits" USING btree ("key_hmac","action","window_started_at");--> statement-breakpoint
CREATE INDEX "member_otp_phone_created_idx" ON "member_otp_challenges" USING btree ("phone","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "customers_line_id_uq" ON "customers" USING btree ("line_id") WHERE "customers"."line_id" IS NOT NULL;