"use client";

/**
 * Dashboard error boundary (Module 7 unified shell): renders a recoverable
 * error state instead of a blank page, with retry via router reset.
 */
export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto max-w-xl space-y-3 rounded-lg border border-red-300 bg-red-50 p-6 text-center dark:bg-red-950/40">
      <h2 className="text-lg font-semibold text-red-900 dark:text-red-200">Something went wrong loading this view</h2>
      <p className="text-sm text-red-800 dark:text-red-300">
        {error.message || "An unexpected error occurred. Your data is safe — this is a display failure."}
      </p>
      {error.digest ? <p className="text-xs text-red-700 dark:text-red-400">Reference: {error.digest}</p> : null}
      <button
        type="button"
        onClick={() => reset()}
        className="rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
      >
        Try again
      </button>
    </div>
  );
}
