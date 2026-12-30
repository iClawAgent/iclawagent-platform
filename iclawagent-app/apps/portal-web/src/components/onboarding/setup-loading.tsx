import { RefreshCw } from "lucide-react";

/**
 * Setup-page loading spinner. Extracted from `setup-experience.tsx` (D20) so
 * `<SetupGate />` and `<SetupExperience />` share the exact same visual —
 * there is no double flash or visual change on `/setup` versus today.
 */
export function SetupLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-zinc-950">
      <div className="flex items-center gap-3 rounded-full border border-slate-200 bg-white px-5 py-3 text-sm text-slate-600 shadow-sm dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400">
        <RefreshCw className="h-4 w-4 animate-spin" />
        Loading setup...
      </div>
    </div>
  );
}
