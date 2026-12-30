import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../db/schema";
import {
  YEAR_END_CAMPAIGN, exactMoneySatang, issueYearEndCouponForBill, redeemYearEndCouponForBill,
  shouldIssueYearEndCoupon, yearEndCouponRedeemBlocker,
} from "./year-end-coupon";
const earn = new Date("2026-12-30T17:00:00Z"); // midnight in Bangkok, 31 Dec
const redeem = new Date("2026-12-31T17:00:00Z"); // 1 Jan
const last = new Date("2027-01-31T16:59:59Z");
const after = new Date("2027-01-31T17:00:00Z");
describe("SEE YOU IN 2027 pure campaign limits", () => {
  const input = { active: true, branchCode: "GARDEN", amountSatang: 202600, occurredAt: earn, dineInConfirmed: true };
  it.each([
    [{},true], [{ amountSatang: 202599 },false], [{ amountSatang: 202601 },true],
    [{ branchCode: "RATCHAYOTHIN" },false], [{ dineInConfirmed:false },false], [{active:false},false],
    [{occurredAt:new Date("2026-12-30T16:59:59Z")},false],
    [{occurredAt:new Date("2026-12-31T16:59:59Z")},true],
    [{occurredAt:redeem},false],
  ])("issue %j => %s", (patch,expected) => expect(shouldIssueYearEndCoupon({...input,...patch})).toBe(expected));
  const r = {today:"2027-01-01",branchCode:"GARDEN",amountSatang:150000,billNo:"POS-1",noOtherPromo:true};
  it.each([
    [{},null],[{today:"2026-12-31"},"คูปองใช้ได้ตั้งแต่ 1 ม.ค. 2570"],
    [{today:"2027-01-31"},null],[{today:"2027-02-01"},"คูปองหมดอายุแล้ว"],
    [{branchCode:"RATCHAYOTHIN"},"คูปองใช้ได้เฉพาะ MANA Garden"],
    [{amountSatang:149999},"ยอดก่อนลดต้องครบ 1,500 บาท"],
    [{amountSatang:null},"ยอดก่อนลดต้องครบ 1,500 บาท"],
    [{billNo:""},"กรุณากรอกเลขบิล POS"],
    [{noOtherPromo:false},"กรุณายืนยันว่ารับประทานที่ร้านและไม่ใช้โปรอื่นร่วม"],
  ])("redeem %j => %s",(patch,expected)=>expect(yearEndCouponRedeemBlocker({...r,...patch})).toBe(expected));
  it("uses exact satang and rejects forged sub-satang amounts",()=>{
    expect(exactMoneySatang("2026.00")).toBe(202600);
    expect(exactMoneySatang("1499.99")).toBe(149999);
    expect(exactMoneySatang("1499.999")).toBeNull();
    expect(exactMoneySatang("1e6")).toBeNull();
  });
});
describe("migrated database: issue and redeem with actual constraints",()=>{
  let pg:PGlite; let db:ReturnType<typeof drizzle<typeof schema>>;
  let garden:number, ratch:number, cust:number, uid:number, campaignId:number, c1:number,c2:number;
  beforeAll(async()=>{
    pg=new PGlite();db=drizzle(pg,{schema});await migrate(db,{migrationsFolder:"./drizzle"});
    const branches=await db.insert(schema.branches).values([{code:"GARDEN",name:"Garden"},{code:"RATCHAYOTHIN",name:"Ratch"}]).returning();
    garden=branches[0].id;ratch=branches[1].id;
    const [customer]=await db.insert(schema.customers).values({code:"TEST-ONLY",firstName:"Test",phone:"0000000001"}).returning();cust=customer.id;
    const [user]=await db.insert(schema.users).values({email:"test@example.invalid",name:"Test",role:"staff",passwordHash:"not-a-login",branchId:garden}).returning();uid=user.id;
    const [campaign]=await db.select().from(schema.campaigns).where(eq(schema.campaigns.code,YEAR_END_CAMPAIGN));campaignId=campaign.id;
    expect(campaign.active).toBe(false);
  },30000);
  afterAll(async()=>{await pg?.close()});
  async function issue(billNo:string,amount=202600,branchId=garden,dine=true,occurredAt=earn,branchCode=branchId===garden?"GARDEN":"RATCHAYOTHIN"){
    return db.transaction(async tx=>{
      const [bill]=await tx.insert(schema.transactions).values({customerId:cust,branchId,billNo,netAmountSatang:amount,occurredAt,createdById:uid}).returning();
      return issueYearEndCouponForBill(tx,bill,branchCode,dine);
    });
  }
  it("starts disabled, then issue from exactly qualifying verified Garden bills only",async()=>{
    expect(await issue("disabled")).toBeNull();
    await db.update(schema.campaigns).set({active:true}).where(eq(schema.campaigns.id,campaignId));
    expect(await issue("below",202599)).toBeNull();
    expect(await issue("other",202600,ratch)).toBeNull();
    expect(await issue("takeout",250000,garden,false)).toBeNull();
    expect(await issue("after",250000,garden,true,redeem)).toBeNull();
    expect(await issue("POS-a")).toMatch(/^NY27G-/);
    expect(await issue("pos-A")).toBeNull(); // case-insensitive original receipt
    await expect(issue("POS-a")).rejects.toThrow(); // existing POS uniqueness
    expect(await issue("POS-b",300000)).toMatch(/^NY27G-/); // same member, different bill
    const list=await db.select().from(schema.coupons).where(eq(schema.coupons.campaignId,campaignId));
    expect(list).toHaveLength(2); expect(list[0].customerId).toBe(cust);
    // Old bulk distribution and old redemption fail at the database too.
    await expect(db.insert(schema.coupons).values({campaignId,customerId:cust,code:"OLD-BULK",expiresAt:"2027-01-31"})).rejects.toThrow();
    await expect(db.update(schema.coupons).set({status:"used",usedAt:redeem,usedBranchId:garden,usedById:uid}).where(eq(schema.coupons.id,list[0].id))).rejects.toThrow();
    expect(list.every(c=>c.issuedTransactionId!==null && c.expiresAt==="2027-01-31")).toBe(true);
    c1=list[0].id;c2=list[1].id;
  });
  const use=(id:number,patch:Partial<Parameters<typeof redeemYearEndCouponForBill>[1]>={})=>db.transaction(tx=>redeemYearEndCouponForBill(tx,{couponId:id,branchId:garden,userId:uid,billNo:"JAN-1",amountSatang:150000,noOtherPromo:true,now:redeem,...patch}));
  it("blocks before Jan, wrong branch, low amount, overlapping promo and after month-end",async()=>{
    expect(await use(c1,{now:earn})).toHaveProperty("error");
    expect(await use(c1,{branchId:ratch})).toHaveProperty("error");
    expect(await use(c1,{amountSatang:149999})).toHaveProperty("error");
    expect(await use(c1,{noOtherPromo:false})).toHaveProperty("error");
    expect(await use(c1,{now:after})).toHaveProperty("error");
  });
  it("redeems once, rejects reused receipt on another earned coupon, accepts month end",async()=>{
    expect(await use(c1)).toHaveProperty("code");
    expect(await use(c1,{billNo:"JAN-2"})).toHaveProperty("error");
    await expect(use(c2,{billNo:"jan-1"})).rejects.toThrow();
    expect(await use(c2,{billNo:"JAN-2",now:last})).toHaveProperty("code");
    const list=await db.select().from(schema.coupons).where(eq(schema.coupons.campaignId,campaignId));
    expect(list.every(c=>c.status==="used" && c.redemptionAmountSatang===150000)).toBe(true);
  });
  it("preserves legacy one-per-customer campaign uniqueness and does not touch points",async()=>{
    const [legacy]=await db.insert(schema.campaigns).values({code:"LEGACY",name:"legacy",discountText:"existing"}).returning();
    await db.insert(schema.coupons).values({campaignId:legacy.id,customerId:cust,code:"L1"});
    await expect(db.insert(schema.coupons).values({campaignId:legacy.id,customerId:cust,code:"L2"})).rejects.toThrow();
    expect(await db.select().from(schema.pointsLedger)).toHaveLength(0);
  });
});
