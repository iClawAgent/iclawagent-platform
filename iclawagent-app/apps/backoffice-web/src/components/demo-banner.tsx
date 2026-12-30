import { DEMO_MODE, DEMO_PORTAL_URL } from "@/lib/demo/config";

export function DemoBanner() {
  if (!DEMO_MODE) return null;
  return (
    <div
      role="status"
      className="shrink-0 border-b border-amber-300 bg-amber-100 px-4 py-2 text-center text-sm font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
    >
      Demo — sample data, changes are disabled
      {DEMO_PORTAL_URL && (
        <>
          {" · "}
          <a href={DEMO_PORTAL_URL} className="underline underline-offset-2">
            Member portal demo →
          </a>
        </>
      )}
    </div>
  );
}
