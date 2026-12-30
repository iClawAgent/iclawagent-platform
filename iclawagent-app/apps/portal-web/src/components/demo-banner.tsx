import { DEMO_ADMIN_URL, DEMO_MODE } from "@/lib/demo/config";

/** Sits above dialogs (z-50). Only the link takes clicks, so it never blocks the page. */
export function DemoBanner() {
  if (!DEMO_MODE) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-3 z-[60] flex justify-center px-4">
      <p className="rounded-full border border-amber-300 bg-amber-100 px-4 py-1.5 text-center text-xs font-semibold text-amber-900 shadow-lg dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
        Demo — sample data, changes are disabled
        {DEMO_ADMIN_URL && (
          <>
            {" · "}
            <a href={DEMO_ADMIN_URL} className="pointer-events-auto underline underline-offset-2">
              Admin console demo →
            </a>
          </>
        )}
      </p>
    </div>
  );
}
