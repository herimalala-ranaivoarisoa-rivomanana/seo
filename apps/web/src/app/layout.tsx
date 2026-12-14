import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "SEO Intelligence Platform",
  description: "Multi-tenant SEO intelligence, audit and automation platform.",
};

/**
 * Root layout (App Router).
 *
 * `suppressHydrationWarning` on <html>/<body> only silences attribute
 * mismatches injected by browser extensions (e.g. Bitdefender's
 * `bis_skin_checked` / `bis_register`) before React hydrates — it does not
 * suppress warnings for real mismatches in our own markup deeper in the tree.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
