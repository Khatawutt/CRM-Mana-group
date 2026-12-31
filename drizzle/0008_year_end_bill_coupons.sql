-- Existing campaigns and balances are preserved. Earned campaign is disabled until explicitly enabled.
ALTER TABLE "coupons" ADD COLUMN "issued_transaction_id" integer REFERENCES "transactions"("id");--> statement-breakpoint
ALTER TABLE "coupons" ADD COLUMN "issue_bill_key" text;--> statement-breakpoint
ALTER TABLE "coupons" ADD COLUMN "redemption_bill_no" text;--> statement-breakpoint
ALTER TABLE "coupons" ADD COLUMN "redemption_amount_satang" integer;--> statement-breakpoint
DROP INDEX "coupons_campaign_customer_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "coupons_campaign_customer_uq" ON "coupons" ("campaign_id","customer_id") WHERE "issued_transaction_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "coupons_issue_transaction_uq" ON "coupons" ("issued_transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "coupons_issue_bill_key_uq" ON "coupons" ("issue_bill_key");--> statement-breakpoint
CREATE UNIQUE INDEX "coupons_redemption_bill_uq" ON "coupons" ("used_branch_id","redemption_bill_no");--> statement-breakpoint
INSERT INTO "campaigns" ("code","name","type","discount_text","description","starts_at","ends_at","active")
VALUES ('NY27GARDEN','SEE YOU IN 2027 | MANA Garden','general','ลด 200 บาท เมื่อทานครบ 1,500 บาท/บิล เฉพาะ Garden','รับ 31 ธ.ค. 2569 จากบิลสุทธิ 2,026 บาทขึ้นไป · ใช้ 1–31 ม.ค. 2570 · 1 คูปอง/บิล · ไม่ร่วมโปรอื่น · รับประทานที่ร้านเท่านั้น','2027-01-01','2027-01-31',false);
--> statement-breakpoint
-- Old immutable deployments can share the DB. Guard only this campaign at DB level
-- so old bulk-issue/redeem code cannot bypass the new bill/date/branch restrictions.
CREATE FUNCTION mana_year_end_bill_coupon_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  new_code text;
  old_code text;
  campaign_active boolean;
  source_bill record;
  redeem_branch text;
BEGIN
  SELECT code, active INTO new_code, campaign_active FROM campaigns WHERE id = NEW.campaign_id;
  IF TG_OP = 'UPDATE' THEN
    SELECT code INTO old_code FROM campaigns WHERE id = OLD.campaign_id;
    IF old_code = 'NY27GARDEN' AND (
      NEW.campaign_id IS DISTINCT FROM OLD.campaign_id OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR
      NEW.issued_transaction_id IS DISTINCT FROM OLD.issued_transaction_id OR NEW.issue_bill_key IS DISTINCT FROM OLD.issue_bill_key OR
      NEW.code IS DISTINCT FROM OLD.code OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
    ) THEN
      RAISE EXCEPTION 'Earned coupon issue details are immutable' USING ERRCODE='23514';
    END IF;
    IF old_code = 'NY27GARDEN' AND OLD.status = 'used' AND NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'Earned coupon already used' USING ERRCODE='23514';
    END IF;
  END IF;
  IF new_code IS DISTINCT FROM 'NY27GARDEN' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' OR old_code IS DISTINCT FROM 'NY27GARDEN' THEN
    SELECT t.customer_id, t.branch_id, t.bill_no, t.net_amount_satang, t.occurred_at, b.code AS branch_code
      INTO source_bill FROM transactions t JOIN branches b ON b.id=t.branch_id WHERE t.id=NEW.issued_transaction_id;
    IF NOT FOUND OR NOT campaign_active OR source_bill.customer_id IS DISTINCT FROM NEW.customer_id
      OR source_bill.branch_code <> 'GARDEN' OR source_bill.net_amount_satang < 202600
      OR (source_bill.occurred_at AT TIME ZONE 'Asia/Bangkok')::date <> DATE '2026-12-31'
      OR NEW.issue_bill_key IS DISTINCT FROM (source_bill.branch_id::text || ':' || upper(regexp_replace(trim(source_bill.bill_no), '[[:space:]]+', '', 'g')))
      OR NEW.expires_at IS DISTINCT FROM DATE '2027-01-31' OR NEW.status <> 'active' THEN
      RAISE EXCEPTION 'Earned coupon requires an eligible Garden receipt' USING ERRCODE='23514';
    END IF;
  END IF;
  IF NEW.status = 'used' THEN
    SELECT code INTO redeem_branch FROM branches WHERE id=NEW.used_branch_id;
    IF redeem_branch IS DISTINCT FROM 'GARDEN' OR NEW.used_at IS NULL OR
      (NEW.used_at AT TIME ZONE 'Asia/Bangkok')::date NOT BETWEEN DATE '2027-01-01' AND DATE '2027-01-31'
      OR coalesce(NEW.redemption_amount_satang,0) < 150000 OR nullif(trim(NEW.redemption_bill_no),'') IS NULL THEN
      RAISE EXCEPTION 'Earned coupon redemption requires a qualifying Garden receipt in January' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER mana_year_end_bill_coupon_guard BEFORE INSERT OR UPDATE ON coupons
FOR EACH ROW EXECUTE FUNCTION mana_year_end_bill_coupon_guard();
