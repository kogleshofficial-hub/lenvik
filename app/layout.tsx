import type { Metadata } from "next";
import "./globals.css";
import "./automation.css";
export const metadata: Metadata = {
  title: "Lenvik | AI Automation Without Node Spaghetti",
  description: "Build local-first automations from plain English. Verify data, map changed fields, and send real Slack, Discord, and HTTPS webhook actions from your workspace."
};
export default function RootLayout({children}:{children:React.ReactNode}) { return <html lang="en"><body>{children}</body></html>; }
