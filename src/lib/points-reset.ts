import "server-only";
import { db } from "@/db";
import {
  ensureLaunchPointsResetWithDb,
  executePointsResetWithDb,
  getPointsCampaignStatusWithDb,
  previewPointsResetWithDb,
  type ExecutePointsResetOptions,
} from "@/lib/points-reset-core";

export async function ensureLaunchPointsReset(now = new Date()) {
  return ensureLaunchPointsResetWithDb(db, { now });
}

export async function executePointsReset(opts: ExecutePointsResetOptions) {
  return executePointsResetWithDb(db, opts);
}

export async function previewPointsReset(opts?: { cutoffAt?: Date }) {
  return previewPointsResetWithDb(db, opts);
}

export async function getPointsCampaignStatus(now = new Date()) {
  await ensureLaunchPointsReset(now);
  return getPointsCampaignStatusWithDb(db, now);
}
