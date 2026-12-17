"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type BarcodeDetectorLike = {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
};

export function QrCameraScanner() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function start() {
      setError(null);
      const DetectorCtor = (globalThis as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike })
        .BarcodeDetector;
      if (!DetectorCtor) {
        setError("เบราว์เซอร์นี้ยังไม่รองรับการสแกน QR ผ่านกล้องโดยตรง (แนะนำ Chrome / Edge / Android หรือใช้เครื่องสแกน USB)");
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("ไม่สามารถเข้าถึงกล้องได้ (ต้องเปิดผ่าน HTTPS หรือ localhost)");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (!active) return;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        const detector = new DetectorCtor({ formats: ["qr_code"] });

        const tick = async () => {
          if (!active || !videoRef.current) return;
          try {
            if (videoRef.current.readyState >= 2) {
              const codes = await detector.detect(videoRef.current);
              const found = codes.find((c) => c.rawValue?.trim())?.rawValue?.trim();
              if (found) {
                setOpen(false);
                router.push(`/redeem?q=${encodeURIComponent(found)}`);
                return;
              }
            }
          } catch {
            // ignore transient frame decode errors
          }
          timer = setTimeout(tick, 250);
        };
        timer = setTimeout(tick, 300);
      } catch {
        setError("ไม่สามารถเปิดกล้องได้ กรุณาอนุญาตสิทธิ์กล้องในเบราว์เซอร์");
      }
    }

    start();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open, router]);

  return (
    <>
      <button type="button" onClick={() => setOpen((v) => !v)} className="btn-ghost shrink-0">
        {open ? "ปิดกล้อง" : "สแกนกล้อง"}
      </button>
      {open && (
        <div className="mt-3 w-full rounded-xl border border-line bg-ivory p-4">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">สแกน QR บัตรสมาชิกของลูกค้า</p>
            <button type="button" onClick={() => setOpen(false)} className="text-xs text-muted hover:underline">
              ปิด
            </button>
          </div>
          {error ? (
            <p className="mt-2 text-xs text-danger">{error}</p>
          ) : (
            <div className="relative mx-auto mt-3 max-w-sm overflow-hidden rounded-lg bg-black">
              <video ref={videoRef} playsInline muted className="aspect-square w-full object-cover" />
              <div className="pointer-events-none absolute inset-8 rounded-xl border-2 border-champagne/80" />
            </div>
          )}
        </div>
      )}
    </>
  );
}
