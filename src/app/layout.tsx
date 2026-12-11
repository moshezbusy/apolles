import type { Metadata } from "next";
import { Heebo } from "next/font/google";
import { DemoBanner } from "@/components/DemoBanner";
import { MenuCloser } from "@/components/MenuCloser";
import "./globals.css";

// Heebo (owner decision 2026-12-11): served from this site (next/font copies it at build time),
// so no page asks Google for it. Latin for the app, Hebrew for client quotes in Hebrew.
const heebo = Heebo({ subsets: ["latin", "hebrew"], variable: "--font-heebo", display: "swap" });

export const metadata: Metadata = {
  title: "Apolles",
  description: "B2B hotel booking for travel agents",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${heebo.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <DemoBanner />
        {children}
        <MenuCloser />
      </body>
    </html>
  );
}
