// MANA Smart CRM — Phase 1 database schema (Development only).
// Money is stored as integer satang (1 THB = 100 satang) to avoid rounding errors.
import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  timestamp,
  date,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

export const ROLES = ["owner", "bom", "supervisor", "staff"] as const;
export type Role = (typeof ROLES)[number];

// ── Organization ────────────────────────────────────────────────
export const branches = pgTable("branches", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(), // GARDEN / RATCHAYOTHIN
  name: text("name").notNull(),
  concept: text("concept"),
  active: boolean("active").notNull().default(true),
});

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: text("role", { enum: ROLES }).notNull(),
  // null = all branches (owner / BOM). Supervisor & staff are scoped to one branch.
  branchId: integer("branch_id").references(() => branches.id),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ── Customer ────────────────────────────────────────────────────
export const customers = pgTable(
  "customers",
  {
    id: serial("id").primaryKey(),
    code: text("code").notNull().unique(), // MANA-000001, shared by both branches
    firstName: text("first_name").notNull(),
    lastName: text("last_name"),
    nickname: text("nickname"),
    phone: text("phone").notNull(), // normalized digits only, e.g. 0812345678
    lineId: text("line_id"),
    email: text("email"),
    birthday: date("birthday"),
    preferredBranchId: integer("preferred_branch_id").references(() => branches.id),
    favoriteMenu: text("favorite_menu"),
    // Sensitive: restricted, never used for marketing.
    dietaryInfo: text("dietary_info"),
    isCorporate: boolean("is_corporate").notNull().default(false),
    companyName: text("company_name"),
    source: text("source"), // walk-in / QR / LINE / website ...
    registeredBranchId: integer("registered_branch_id").references(() => branches.id),
    createdById: integer("created_by_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("customers_phone_uq").on(t.phone), index("customers_name_idx").on(t.firstName)],
);

export const CONSENT_TYPES = ["privacy_notice", "marketing"] as const;

// Append-only consent history (PDPA): latest row per type is the current state.
export const customerConsents = pgTable("customer_consents", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull().references(() => customers.id),
  type: text("type", { enum: CONSENT_TYPES }).notNull(),
  granted: boolean("granted").notNull(),
  channel: text("channel"), // counter / LINE / web
  recordedById: integer("recorded_by_id").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ── Membership ──────────────────────────────────────────────────
// Tier values are configurable by BOM. Defaults follow the current MANA Membership poster.
export const membershipTiers = pgTable("membership_tiers", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(), // LAVENDER / OLIVE / SAGE
  name: text("name").notNull(),
  subtitle: text("subtitle"),
  rank: integer("rank").notNull(),
  // Net spending within the tier window (2 years) needed to reach this tier (satang).
  minSpendSatang: integer("min_spend_satang").notNull().default(0),
  // Spend needed for 1 point (satang). 2500 = 25 THB per point. 0 = no points.
  satangPerPoint: integer("satang_per_point").notNull().default(0),
  benefits: text("benefits"),
  approved: boolean("approved").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const memberships = pgTable("memberships", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull().unique().references(() => customers.id),
  tierId: integer("tier_id").notNull().references(() => membershipTiers.id),
  joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  tierChangedAt: timestamp("tier_changed_at", { withTimezone: true }).notNull().defaultNow(),
});

// Point redemption menu (แลกซื้อเมนูราคาพิเศษด้วยแต้ม).
export const rewards = pgTable("rewards", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  pointsCost: integer("points_cost").notNull(),
  memberPriceSatang: integer("member_price_satang").notNull().default(0),
  normalPriceSatang: integer("normal_price_satang"),
  rank: integer("rank").notNull().default(0),
  validUntil: date("valid_until"),
  active: boolean("active").notNull().default(true),
});

export const POINT_ENTRY_TYPES = ["earn", "redeem", "adjust", "expire", "reverse"] as const;

// Points can only change through ledger rows. Balance = SUM(points).
export const pointsLedger = pgTable("points_ledger", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull().references(() => customers.id),
  type: text("type", { enum: POINT_ENTRY_TYPES }).notNull(),
  points: integer("points").notNull(),
  reason: text("reason"),
  transactionId: integer("transaction_id").references(() => transactions.id),
  branchId: integer("branch_id").references(() => branches.id),
  createdById: integer("created_by_id").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ── Transaction ─────────────────────────────────────────────────
export const transactions = pgTable(
  "transactions",
  {
    id: serial("id").primaryKey(),
    customerId: integer("customer_id").references(() => customers.id),
    branchId: integer("branch_id").notNull().references(() => branches.id),
    // Bill number from POS (or manual). Unique per branch to block double posting.
    billNo: text("bill_no").notNull(),
    source: text("source").notNull().default("manual"), // manual / pos
    netAmountSatang: integer("net_amount_satang").notNull(),
    guests: integer("guests"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    note: text("note"),
    createdById: integer("created_by_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("transactions_branch_bill_uq").on(t.branchId, t.billNo),
    index("transactions_customer_idx").on(t.customerId),
    index("transactions_occurred_idx").on(t.occurredAt),
  ],
);

// ── Point Adjustment Approvals (Phase 2) ────────────────────────
export const POINT_ADJUST_STATUSES = ["pending", "approved", "rejected"] as const;
export type PointAdjustStatus = (typeof POINT_ADJUST_STATUSES)[number];

export const pointAdjustmentRequests = pgTable(
  "point_adjustment_requests",
  {
    id: serial("id").primaryKey(),
    customerId: integer("customer_id").notNull().references(() => customers.id),
    branchId: integer("branch_id").references(() => branches.id),
    points: integer("points").notNull(),
    reason: text("reason").notNull(),
    status: text("status", { enum: POINT_ADJUST_STATUSES }).notNull().default("pending"),
    requestedById: integer("requested_by_id").notNull().references(() => users.id),
    reviewedById: integer("reviewed_by_id").references(() => users.id),
    reviewNote: text("review_note"),
    ledgerId: integer("ledger_id").references(() => pointsLedger.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  },
  (t) => [index("point_adj_req_status_idx").on(t.status, t.createdAt)],
);

// ── Campaigns & Coupons (Phase 2) ───────────────────────────────
export const CAMPAIGN_TYPES = ["birthday", "at_risk", "vip", "general"] as const;
export type CampaignType = (typeof CAMPAIGN_TYPES)[number];

export const campaigns = pgTable("campaigns", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  type: text("type", { enum: CAMPAIGN_TYPES }).notNull().default("general"),
  targetSegment: text("target_segment"), // null = all segments
  description: text("description"),
  discountText: text("discount_text").notNull(),
  startsAt: date("starts_at"),
  endsAt: date("ends_at"),
  active: boolean("active").notNull().default(true),
  createdById: integer("created_by_id").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const COUPON_STATUSES = ["active", "used", "expired"] as const;
export type CouponStatus = (typeof COUPON_STATUSES)[number];

export const coupons = pgTable(
  "coupons",
  {
    id: serial("id").primaryKey(),
    campaignId: integer("campaign_id").notNull().references(() => campaigns.id),
    customerId: integer("customer_id").notNull().references(() => customers.id),
    code: text("code").notNull().unique(),
    status: text("status", { enum: COUPON_STATUSES }).notNull().default("active"),
    expiresAt: date("expires_at"),
    usedAt: timestamp("used_at", { withTimezone: true }),
    usedBranchId: integer("used_branch_id").references(() => branches.id),
    usedById: integer("used_by_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("coupons_campaign_customer_uq").on(t.campaignId, t.customerId),
    index("coupons_customer_status_idx").on(t.customerId, t.status),
  ],
);

// ── Governance ──────────────────────────────────────────────────
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").references(() => users.id),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id"),
    branchId: integer("branch_id").references(() => branches.id),
    details: jsonb("details"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_created_idx").on(t.createdAt)],
);
