import { redirect } from "next/navigation";
import { Suspense } from "react";
import { QuoteTracker } from "@/components/quote-tracker";
import { getWorkspaceContext } from "@/lib/auth/workspace";

async function WorkspaceQuotes() {
  const context = await getWorkspaceContext();
  if (!context) {
    redirect("/login");
  }

  const storageKey = `zooka:quotes:v1:${context.organizationId}:${context.user.id}`;
  return <QuoteTracker key={storageKey} storageKey={storageKey} />;
}

export default function QuotesPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8" dir="rtl">
      <h1 className="mb-4 text-2xl font-semibold">متابعة عروض الأسعار</h1>
      <Suspense fallback={<p role="status">جارٍ التحميل…</p>}>
        <WorkspaceQuotes />
      </Suspense>
    </main>
  );
}
