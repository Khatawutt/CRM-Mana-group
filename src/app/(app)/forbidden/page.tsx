import Link from "next/link";

export default function Forbidden() {
  return (
    <div className="card mx-auto max-w-md text-center">
      <h1 className="text-lg font-semibold">ไม่มีสิทธิ์เข้าถึงหน้านี้</h1>
      <p className="mt-2 text-sm text-muted">สิทธิ์ของบัญชีนี้ไม่ครอบคลุมหน้าที่เลือก</p>
      <Link href="/customers" className="btn-ghost mt-4">ไปหน้าลูกค้า</Link>
    </div>
  );
}
