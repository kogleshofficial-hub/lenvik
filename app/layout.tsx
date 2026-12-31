import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Lenvik | Real document reconciliation",
  description: "Check invoices, receipts, purchase orders, and shipping documents in your browser. Export an editable Excel audit report without uploading files to a server."
};
export default function RootLayout({children}:{children:React.ReactNode}) { return <html lang="en"><body>{children}</body></html>; }
