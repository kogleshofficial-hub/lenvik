import type { Metadata } from "next";
import "./globals.css";
import "./automation.css";
export const metadata: Metadata = {
  title: "Lenvik | Automation & Operations Verification",
  description: "Build browser-first automation pipelines, verify freight and business records, process PDF, image, and spreadsheet files locally, and route approved actions through a stateless HTTPS relay."
};
export default function RootLayout({children}:{children:React.ReactNode}) { return <html lang="en"><body>{children}</body></html>; }
