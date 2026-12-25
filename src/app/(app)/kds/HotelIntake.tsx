"use client";

import { useState } from "react";
import { DEFAULT_HOTEL_INTAKE_REASONS, describeHotelIntakePause, type HotelIntakeState } from "@/lib/hotel-intake";
import styles from "./kds.module.css";

const OTHER_REASON = "อื่นๆ";

export function HotelIntakeButton({
  state,
  canManage,
  onOpenModal,
}: {
  state: HotelIntakeState;
  canManage: boolean;
  onOpenModal: () => void;
}) {
  const label = state.open ? "🟢 เปิดรับโรงแรมอยู่" : "🔴 ปิดรับโรงแรมอยู่";
  const tone = state.open ? styles.toolBtnOn : styles.toolBtnPaused;
  if (!canManage) {
    return (
      <span className={`${styles.toolBtn} ${tone}`} style={{ cursor: "default" }} title="เฉพาะ Supervisor / BOM เท่านั้นที่เปิดหรือปิดได้">
        {label}
      </span>
    );
  }
  return (
    <button type="button" className={`${styles.toolBtn} ${tone}`} onClick={onOpenModal}>
      {label}
    </button>
  );
}

export function HotelIntakeBanner({
  state,
  nowMs,
  canManage,
  onOpenModal,
}: {
  state: HotelIntakeState;
  nowMs: number;
  canManage: boolean;
  onOpenModal: () => void;
}) {
  if (state.open) return null;
  const { stale, detail } = describeHotelIntakePause(state, nowMs);
  return (
    <div className={`${styles.intakeBanner} ${stale ? styles.intakeBannerStale : ""}`} role="status">
      <div>
        <div className={styles.intakeBannerTitle}>
          {stale ? "⚠️ ยังปิดรับออเดอร์โรงแรมค้างจากวันก่อน — ต้องมีคนกดเปิด" : "⛔ ปิดรับออเดอร์โรงแรมอยู่"}
        </div>
        <div className={styles.intakeBannerSub}>{detail}</div>
      </div>
      {canManage ? (
        <button type="button" className={`${styles.btn} ${styles.btnPrint}`} onClick={onOpenModal}>
          เปิดรับออเดอร์โรงแรม
        </button>
      ) : (
        <span className={styles.intakeBannerSub}>แจ้ง Supervisor / BOM เพื่อเปิดรับ</span>
      )}
    </div>
  );
}

/** เปิดหน้าต่างใหม่ทุกครั้ง (mount ใหม่) รหัสหัวหน้างานจึงไม่ถูกจำไว้ */
export function HotelIntakeModal({
  opening,
  reasonOptions,
  onClose,
  onSubmit,
}: {
  opening: boolean;
  reasonOptions: string[];
  onClose: () => void;
  /** คืนข้อความ error หรือ null เมื่อบันทึกสำเร็จ */
  onSubmit: (input: { open: boolean; reason: string; supervisorCode: string }) => Promise<string | null>;
}) {
  const [picked, setPicked] = useState("");
  const [detail, setDetail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = reasonOptions.length > 0 ? reasonOptions : DEFAULT_HOTEL_INTAKE_REASONS;

  const close = () => {
    if (!busy) onClose();
  };

  const submit = async () => {
    if (busy) return;
    const extra = detail.trim();
    if (!opening && !picked) return setError("กรุณาเลือกเหตุผลที่ปิดรับ");
    if (!opening && picked === OTHER_REASON && extra.length < 2) return setError("กรุณาระบุรายละเอียดเพิ่มเติม");
    if (!code.trim()) return setError("กรุณากรอกรหัสหัวหน้างาน");
    const reason = opening ? "" : picked === OTHER_REASON ? extra : extra ? `${picked}: ${extra}` : picked;
    setBusy(true);
    setError(null);
    const failure = await onSubmit({ open: opening, reason, supervisorCode: code.trim() });
    if (failure === null) return; // สำเร็จ: หน้าหลักปิดหน้าต่างนี้แล้ว
    setCode("");
    setError(failure);
    setBusy(false);
  };

  return (
    <div className={styles.modalBackdrop} onClick={close}>
      <div
        className={styles.modalCard}
        style={{ maxWidth: 500 }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="hotel-intake-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.modalHead}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: "#b5523b" }}>เฉพาะ Supervisor / BOM</div>
            <h2 id="hotel-intake-title" className={styles.modalTitle}>
              {opening ? "เปิดรับออเดอร์โรงแรม" : "ปิดรับออเดอร์โรงแรม"}
            </h2>
          </div>
          <button type="button" disabled={busy} className={styles.toolBtn} onClick={close} aria-label="ปิดหน้าต่าง">
            ✕
          </button>
        </div>

        <div className={styles.modalBody}>
          <div className={styles.supSummary}>
            {opening
              ? "แขกจะสั่งอาหารได้ทันทีเมื่อกดยืนยัน (ตามเวลาทำการของร้าน)"
              : "แขกจะสั่งเพิ่มไม่ได้จนกว่าจะมีคนกดเปิด ระบบไม่เปิดให้เอง ออเดอร์ที่รับไว้แล้วทำต่อตามปกติ และอีก 10 นาทีจะยังรับเฉพาะออเดอร์ที่แนบสลิป"}
          </div>

          {error && (
            <div className={styles.alert} style={{ marginBottom: 0 }} role="alert">
              ⚠️ {error}
            </div>
          )}

          {!opening && (
            <>
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="hotel-intake-reason">
                  เหตุผลที่ปิดรับ *
                </label>
                <select
                  id="hotel-intake-reason"
                  className={styles.fieldInput}
                  value={picked}
                  onChange={(e) => setPicked(e.target.value)}
                >
                  <option value="">-- เลือกเหตุผล --</option>
                  {options.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="hotel-intake-detail">
                  รายละเอียดเพิ่มเติม (จำเป็นเมื่อเลือก &quot;อื่นๆ&quot;)
                </label>
                <input
                  id="hotel-intake-detail"
                  type="text"
                  maxLength={150}
                  className={styles.fieldInput}
                  placeholder="เช่น เตาเสีย 1 ตัว"
                  value={detail}
                  onChange={(e) => setDetail(e.target.value)}
                />
              </div>
            </>
          )}

          <div className={styles.fieldGroup}>
            <label className={styles.fieldLabel} htmlFor="hotel-intake-code">
              รหัสหัวหน้างาน (กรอกใหม่ทุกครั้ง) *
            </label>
            <input
              id="hotel-intake-code"
              type="password"
              autoComplete="off"
              className={styles.fieldInput}
              placeholder="กรอกรหัสหัวหน้างาน"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
        </div>

        <div className={styles.modalFoot}>
          <button type="button" disabled={busy} className={`${styles.btn} ${styles.btnPrint}`} onClick={close}>
            กลับ
          </button>
          <button
            type="button"
            disabled={busy}
            className={`${styles.btn} ${opening ? styles.btnPrimary : styles.btnDanger}`}
            onClick={() => void submit()}
          >
            {busy ? "กำลังบันทึก…" : opening ? "ยืนยันเปิดรับ" : "ยืนยันปิดรับ"}
          </button>
        </div>
      </div>
    </div>
  );
}
