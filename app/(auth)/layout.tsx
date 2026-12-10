import { Suspense } from "react";
import { dirOf, fontOf, getLang } from "@/lib/i18n";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // The fallback reserves the height the form will occupy. With an empty
    // fallback the shell streamed first, the footer sat at y=0, and when the
    // form arrived 809 px later it pushed the footer down: measured CLS 0.467
    // on /login against a 0.1 budget. Reserving the viewport height removes the
    // shift instead of hiding it.
    <Suspense fallback={<div className="min-h-[100svh]" dir="rtl" />}>
      <AuthShell>{children}</AuthShell>
    </Suspense>
  );
}

async function AuthShell({ children }: { children: React.ReactNode }) {
  const lang = await getLang();

  return (
    <div dir={dirOf(lang)} lang={lang} style={{ fontFamily: fontOf(lang) }}>
      {children}
    </div>
  );
}
