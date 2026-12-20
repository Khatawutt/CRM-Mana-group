"use client";

import { useState, useTransition } from "react";
import {
  notifyKitchenStartAction,
  sendReservationLineNotificationAction,
  updateReservationStatusAction,
} from "./actions";

export function ReservationStatusButton({
  id,
  status,
  label,
  className,
  confirmMessage,
}: {
  id: number;
  status: string;
  label: string;
  className: string;
  confirmMessage?: string;
}) {
  const [pending, startTransition] = useTransition();

  const onClick = () => {
    if (confirmMessage && !window.confirm(confirmMessage)) return;
    const fd = new FormData();
    fd.set("id", String(id));
    fd.set("status", status);
    startTransition(() => {
      void updateReservationStatusAction(fd);
    });
  };

  return (
    <button type="button" onClick={onClick} disabled={pending} className={className}>
      {pending ? "กำลังบันทึก…" : label}
    </button>
  );
}

export function NotifyKitchenButton({
  kdsEventId,
  reservationId,
  className,
}: {
  kdsEventId: number;
  reservationId: number;
  className: string;
}) {
  const [pending, startTransition] = useTransition();

  const onClick = () => {
    const fd = new FormData();
    fd.set("kdsEventId", String(kdsEventId));
    fd.set("reservationId", String(reservationId));
    startTransition(() => {
      void notifyKitchenStartAction(fd);
    });
  };

  return (
    <button type="button" onClick={onClick} disabled={pending} className={className}>
      {pending ? "กำลังแจ้งครัว…" : "แจ้งครัวเริ่มทำอาหาร"}
    </button>
  );
}

export function ReservationLineNotifyButtons({
  id,
  compact = false,
}: {
  id: number;
  compact?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const send = (type: "confirmed" | "reminder") => {
    setFeedback(null);
    const fd = new FormData();
    fd.set("id", String(id));
    fd.set("type", type);
    startTransition(async () => {
      const res = await sendReservationLineNotificationAction(fd);
      if (res.error) setFeedback({ kind: "error", text: res.error });
      else if (res.ok) setFeedback({ kind: "ok", text: res.ok });
    });
  };

  const confirmClass = compact
    ? "rounded border border-line bg-white px-2 py-0.5 text-emerald hover:bg-ivory disabled:opacity-50"
    : "btn-ghost min-h-[38px] px-3 py-1 text-xs text-emerald disabled:opacity-50";
  const reminderClass = compact
    ? "rounded border border-line bg-white px-2 py-0.5 text-amber-800 hover:bg-ivory disabled:opacity-50"
    : "btn-ghost min-h-[38px] px-3 py-1 text-xs text-amber-800 disabled:opacity-50";

  return (
    <>
      <button type="button" disabled={pending} onClick={() => send("confirmed")} className={confirmClass}>
        {pending ? "กำลังส่ง…" : "ส่ง LINE ยืนยัน"}
      </button>
      <button type="button" disabled={pending} onClick={() => send("reminder")} className={reminderClass}>
        เตือนก่อนนัด
      </button>
      {feedback && (
        <span className={feedback.kind === "error" ? "text-[11px] font-medium text-danger" : "text-[11px] font-medium text-success"}>
          {feedback.kind === "error" ? "⚠ " : "✓ "}
          {feedback.text}
        </span>
      )}
    </>
  );
}
