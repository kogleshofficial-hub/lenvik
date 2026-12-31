import type { Metadata } from "next";
import "./globals.css";
import "./rebuild.css";
import "./automation.css";
export const metadata: Metadata = {
  title: "Lenvik | AI Automation Platform",
  description: "Turn plain-English instructions into editable Trigger, AI and Rules, and Action workflows. Run local checks, process files, poll APIs while the workspace is open, and send verified outbound requests."
};
export default function RootLayout({children}:{children:React.ReactNode}) { return <html lang="en"><body>{children}</body></html>; }
