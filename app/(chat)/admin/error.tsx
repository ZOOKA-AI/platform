"use client";

/**
 * Shown when an admin page fails or its gate does not answer in time (lib/admin/page-guard.tsx),
 * instead of a blank screen. Retrying re-renders the segment.
 */
export default function AdminError({
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  return (
    <div
      className="mx-auto mt-6 w-full max-w-2xl rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-100"
      role="alert"
    >
      <p className="font-medium">
        تعذّر تحميل هذه الصفحة الآن. · This page could not load right now.
      </p>
      <p className="mt-1 text-xs text-amber-100/80">
        لم تُعرض أي بيانات ناقصة. أعد المحاولة بعد لحظات. · No partial data was
        shown. Try again in a moment.
      </p>
      <button
        className="mt-3 rounded-md border border-amber-300/40 px-3 py-1.5 text-xs font-medium hover:bg-amber-300/10"
        onClick={() => retry()}
        type="button"
      >
        إعادة المحاولة · Retry
      </button>
    </div>
  );
}
