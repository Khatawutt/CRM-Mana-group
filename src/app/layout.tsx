import type { Metadata, Viewport } from "next";
import { Noto_Sans_Thai, Cormorant_Garamond } from "next/font/google";
import { isProductionMode } from "@/lib/app-mode";
import "./globals.css";

const thai = Noto_Sans_Thai({ variable: "--font-thai", subsets: ["thai", "latin"], weight: ["400", "500", "600"] });
const display = Cormorant_Garamond({ variable: "--font-display-serif", subsets: ["latin"], weight: ["500", "600"] });

export const metadata: Metadata = {
  title: isProductionMode ? "MANA Smart CRM" : "MANA Smart CRM · Development",
  description: isProductionMode
    ? "Customer Intelligence & Privilege — MANA Group"
    : "Customer Intelligence & Privilege — MANA Group (development build, demo data)",
  robots: { index: false, follow: false },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "MANA CRM",
  },
};

export const viewport: Viewport = {
  themeColor: "#102D25",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="th" className={`${thai.variable} ${display.variable} h-full antialiased`}>
      <body className="min-h-full font-sans">{children}</body>
    </html>
  );
}
