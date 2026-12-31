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
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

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
  (t) => [uniqueIndex("customers_phone_uq").on(t.phone), uniqueIndex("customers_line_id_uq").on(t.lineId).where(sql`${t.lineId} IS NOT NULL`), index("customers_name_idx").on(t.firstName)],
);

export const MEMBER_AUTH_PURPOSES = ["login", "register", "link_line"] as const;
export const memberOtpChallenges = pgTable("member_otp_challenges", {
  id: uuid("id").defaultRandom().primaryKey(),
  phone: text("phone").notNull(),
  customerId: integer("customer_id").references(() => customers.id, { onDelete: "cascade" }),
  purpose: text("purpose", { enum: MEMBER_AUTH_PURPOSES }).notNull(),
  otpHmac: text("otp_hmac").notNull(),
  attemptCount: integer("attempt_count").notNull().default(0),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("member_otp_phone_created_idx").on(t.phone, t.createdAt)]);

export const memberAuthRateLimits = pgTable("member_auth_rate_limits", {
  keyHmac: text("key_hmac").notNull(),
  action: text("action").notNull(),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true }).notNull(),
  count: integer("count").notNull().default(0),
}, (t) => [uniqueIndex("member_auth_rate_limits_key_action_window_uq").on(t.keyHmac, t.action, t.windowStartedAt)]);

export const lineLoginTransactions = pgTable("line_login_transactions", {
  id: uuid("id").defaultRandom().primaryKey(),
  stateHmac: text("state_hmac").notNull().unique(),
  nonceHmac: text("nonce_hmac").notNull(),
  codeVerifierCiphertext: text("code_verifier_ciphertext").notNull(),
  intent: text("intent", { enum: ["login", "link"] }).notNull(),
  customerId: integer("customer_id").references(() => customers.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("line_login_transactions_expiry_idx").on(t.expiresAt)]);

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

// Customer tags & staff notes (Spec v1.0 Database Specification)
export const customerTags = pgTable(
  "customer_tags",
  {
    id: serial("id").primaryKey(),
    customerId: integer("customer_id").notNull().references(() => customers.id),
    tag: text("tag").notNull(),
    createdById: integer("created_by_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("customer_tags_customer_tag_uq").on(t.customerId, t.tag)],
);

export const customerNotes = pgTable(
  "customer_notes",
  {
    id: serial("id").primaryKey(),
    customerId: integer("customer_id").notNull().references(() => customers.id),
    note: text("note").notNull(),
    createdById: integer("created_by_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("customer_notes_customer_idx").on(t.customerId, t.createdAt)],
);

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

// Idempotency & audit record for campaign-wide point resets (e.g. test-phase reset on 1/1/2570).
export const POINTS_RESET_SOURCES = ["auto", "manual", "api", "script"] as const;
export type PointsResetSource = (typeof POINTS_RESET_SOURCES)[number];

export const pointsCampaignResets = pgTable("points_campaign_resets", {
  campaignKey: text("campaign_key").primaryKey(),
  cutoffAt: timestamp("cutoff_at", { withTimezone: true }).notNull(),
  triggerSource: text("trigger_source", { enum: POINTS_RESET_SOURCES }).notNull(),
  resetMembersCount: integer("reset_members_count").notNull().default(0),
  totalPointsCleared: integer("total_points_cleared").notNull().default(0),
  rejectedRequestsCount: integer("rejected_requests_count").notNull().default(0),
  triggeredById: integer("triggered_by_id").references(() => users.id),
  executedAt: timestamp("executed_at", { withTimezone: true }).notNull().defaultNow(),
  note: text("note"),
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
    issuedTransactionId: integer("issued_transaction_id").references(() => transactions.id),
    issueBillKey: text("issue_bill_key"),
    issueCouponOrdinal: integer("issue_coupon_ordinal"),
    redemptionBillNo: text("redemption_bill_no"),
    redemptionAmountSatang: integer("redemption_amount_satang"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("coupons_campaign_customer_uq").on(t.campaignId, t.customerId).where(sql`${t.issuedTransactionId} IS NULL`),
    uniqueIndex("coupons_issue_transaction_uq").on(t.issuedTransactionId, t.issueCouponOrdinal),
    uniqueIndex("coupons_issue_bill_key_uq").on(t.issueBillKey, t.issueCouponOrdinal),
    uniqueIndex("coupons_redemption_bill_uq").on(t.usedBranchId, t.redemptionBillNo),
    index("coupons_customer_status_idx").on(t.customerId, t.status),
  ],
);

// ── Reservations (CRM-05) ───────────────────────────────────────
export const RESERVATION_STATUSES = ["pending", "confirmed", "seated", "completed", "cancelled", "no_show"] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

export const DEPOSIT_STATUSES = ["none", "pending_verify", "paid"] as const;
export type DepositStatus = (typeof DEPOSIT_STATUSES)[number];

export const reservations = pgTable(
  "reservations",
  {
    id: serial("id").primaryKey(),
    customerId: integer("customer_id").references(() => customers.id),
    branchId: integer("branch_id").notNull().references(() => branches.id),
    externalCode: text("external_code"),
    guestName: text("guest_name").notNull(),
    phone: text("phone").notNull(),
    partySize: integer("party_size").notNull(),
    reservedFor: timestamp("reserved_for", { withTimezone: true }).notNull(),
    timeSlot: text("time_slot"),
    seatingZone: text("seating_zone"),
    tableNo: text("table_no"),
    depositStatus: text("deposit_status", { enum: DEPOSIT_STATUSES }).notNull().default("none"),
    depositAmountSatang: integer("deposit_amount_satang").notNull().default(0),
    status: text("status", { enum: RESERVATION_STATUSES }).notNull().default("confirmed"),
    source: text("source").notNull().default("phone"), // phone / walk-in / web / line / store-bot
    note: text("note"),
    lineNotifiedAt: timestamp("line_notified_at", { withTimezone: true }),
    createdById: integer("created_by_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("reservations_branch_date_idx").on(t.branchId, t.reservedFor),
    uniqueIndex("reservations_branch_external_code_uq").on(t.branchId, t.externalCode).where(sql`${t.externalCode} IS NOT NULL`),
    index("reservations_phone_status_idx").on(t.phone, t.status),
  ],
);

// ── Catering & Corporate Events (CRM-06) ────────────────────────
export const corporateAccounts = pgTable("corporate_accounts", {
  id: serial("id").primaryKey(),
  companyName: text("company_name").notNull(),
  contactName: text("contact_name").notNull(),
  phone: text("phone").notNull(),
  email: text("email"),
  taxId: text("tax_id"),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const EVENT_TYPES = ["catering", "lunch_box", "private_event", "corporate_meeting"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const EVENT_LEAD_STATUSES = ["new", "quoted", "negotiating", "won", "lost"] as const;
export type EventLeadStatus = (typeof EVENT_LEAD_STATUSES)[number];

export const eventLeads = pgTable(
  "event_leads",
  {
    id: serial("id").primaryKey(),
    corporateAccountId: integer("corporate_account_id").references(() => corporateAccounts.id),
    customerId: integer("customer_id").references(() => customers.id),
    branchId: integer("branch_id").references(() => branches.id),
    title: text("title").notNull(),
    contactName: text("contact_name").notNull(),
    phone: text("phone").notNull(),
    eventType: text("event_type", { enum: EVENT_TYPES }).notNull().default("catering"),
    eventDate: date("event_date"),
    guests: integer("guests"),
    estimatedValueSatang: integer("estimated_value_satang").notNull().default(0),
    status: text("status", { enum: EVENT_LEAD_STATUSES }).notNull().default("new"),
    note: text("note"),
    assignedToId: integer("assigned_to_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("event_leads_status_idx").on(t.status, t.createdAt)],
);

// ── Customer Feedback (CRM-08) ──────────────────────────────────
export const FEEDBACK_CATEGORIES = ["food", "service", "ambience", "other"] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const FEEDBACK_STATUSES = ["open", "in_progress", "resolved"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const feedback = pgTable(
  "feedback",
  {
    id: serial("id").primaryKey(),
    customerId: integer("customer_id").references(() => customers.id),
    branchId: integer("branch_id").notNull().references(() => branches.id),
    rating: integer("rating").notNull(), // 1 - 5
    category: text("category", { enum: FEEDBACK_CATEGORIES }).notNull().default("service"),
    comment: text("comment"),
    status: text("status", { enum: FEEDBACK_STATUSES }).notNull().default("open"),
    resolutionNote: text("resolution_note"),
    resolvedById: integer("resolved_by_id").references(() => users.id),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("feedback_status_idx").on(t.status, t.createdAt)],
);

// ── Marketing Automation (CRM-09 · Mock Mode in Dev) ────────────
export const automationRules = pgTable("automation_rules", {
  id: serial("id").primaryKey(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  triggerEvent: text("trigger_event").notNull(),
  actionText: text("action_text").notNull(),
  enabled: boolean("enabled").notNull().default(false),
  updatedById: integer("updated_by_id").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const automationLogs = pgTable(
  "automation_logs",
  {
    id: serial("id").primaryKey(),
    ruleKey: text("rule_key").notNull(),
    customerId: integer("customer_id").references(() => customers.id),
    channel: text("channel").notNull().default("mock-line"),
    messagePreview: text("message_preview").notNull(),
    mode: text("mode").notNull().default("mock"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("automation_logs_created_idx").on(t.createdAt)],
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

export const INTEGRATION_SOURCES = ["pos", "line", "reservation", "catering", "api"] as const;
export type IntegrationSource = (typeof INTEGRATION_SOURCES)[number];

export const INTEGRATION_STATUSES = ["processed", "duplicate", "rejected", "mock"] as const;
export type IntegrationStatus = (typeof INTEGRATION_STATUSES)[number];

export const integrationEvents = pgTable(
  "integration_events",
  {
    id: serial("id").primaryKey(),
    source: text("source", { enum: INTEGRATION_SOURCES }).notNull(),
    eventType: text("event_type").notNull(),
    externalId: text("external_id"),
    status: text("status", { enum: INTEGRATION_STATUSES }).notNull().default("processed"),
    summary: text("summary"),
    payload: jsonb("payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("integration_events_source_idx").on(t.source, t.createdAt)],
);

export const KDS_EVENT_TYPES = ["booking", "hotel_order", "cookie_order"] as const;
export type KdsEventType = (typeof KDS_EVENT_TYPES)[number];
export const KDS_QUEUE_STATUSES = ["new", "acknowledged", "preparing", "ready", "done", "cancelled"] as const;
export type KdsQueueStatus = (typeof KDS_QUEUE_STATUSES)[number];

// Unified operational queue. Keep customer contact and payment evidence out of this table.
export const kdsQueueEvents = pgTable(
  "kds_queue_events",
  {
    id: serial("id").primaryKey(),
    eventType: text("event_type", { enum: KDS_EVENT_TYPES }).notNull(),
    source: text("source").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    branchId: integer("branch_id").notNull().references(() => branches.id),
    externalId: text("external_id"),
    displayName: text("display_name").notNull(),
    room: text("room"),
    partySize: integer("party_size"),
    pickupDate: date("pickup_date"),
    pickupSlot: text("pickup_slot"),
    items: jsonb("items").$type<unknown[]>().notNull().default([]),
    paymentStatus: text("payment_status"),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull(),
    note: text("note"),
    status: text("status", { enum: KDS_QUEUE_STATUSES }).notNull().default("new"),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    doneAt: timestamp("done_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("kds_queue_events_source_idempotency_uq").on(t.source, t.idempotencyKey),
    index("kds_queue_events_branch_status_created_idx").on(t.branchId, t.status, t.createdAt),
  ],
);
