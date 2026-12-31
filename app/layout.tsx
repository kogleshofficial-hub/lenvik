import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = { title: "Lenvik | Operations, made clear", description: "Local-first business workers with deterministic checks and an inspectable audit trail." };
export default function RootLayout({children}:{children:React.ReactNode}) { return <html lang="en"><body>{children}</body></html>; }
