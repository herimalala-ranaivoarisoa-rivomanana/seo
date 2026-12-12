import type { ReactNode } from "react";

/** Centered card layout for authentication pages. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-md rounded-lg border bg-card p-6 shadow-sm">
        <h1 className="mb-1 text-xl font-semibold">SEO Intelligence Platform</h1>
        <p className="mb-6 text-sm text-muted-foreground">Sign in to manage your projects, crawls and audits.</p>
        {children}
      </div>
    </main>
  );
}
