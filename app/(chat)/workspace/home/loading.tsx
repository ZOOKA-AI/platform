/**
 * Segment-level fallback for the dashboard, so the sidebar and page frame render at once and only
 * the cards wait for their data (see lib/dashboard/sections.ts for the per-card time limit).
 */
export default function Loading() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 pt-3 pb-6 md:gap-6 md:px-6 md:pt-6">
      <div className="bg-muted/40 h-36 animate-pulse rounded-3xl" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {["first", "second", "third", "fourth", "fifth", "sixth"].map(
          (slot) => (
            <div
              className="bg-muted/40 h-24 animate-pulse rounded-2xl"
              key={slot}
            />
          )
        )}
      </div>
    </div>
  );
}
