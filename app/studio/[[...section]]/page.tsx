import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Studio } from "@/components/studio/studio";
import { getLang } from "@/lib/i18n";
import { isStudioSection, studioSections } from "@/lib/studio";

export const metadata: Metadata = {
  title: "Zooka Studio — نسخة المراجعة",
  robots: { index: false, follow: false },
};

export function generateStaticParams() {
  return [
    { section: [] },
    ...studioSections
      .filter((s) => s.id !== "home")
      .map((s) => ({ section: [s.id] })),
  ];
}

/** Public, isolated review surface. No user/session data or secrets are loaded. */
export default async function StudioPage({
  params,
}: {
  params: Promise<{ section?: string[] }>;
}) {
  const { section } = await params;
  const selected = section?.[0] ?? "home";
  if ((section?.length ?? 0) > 1 || !isStudioSection(selected)) {
    notFound();
  }
  return (
    <Suspense fallback={null}>
      <StudioWithLang section={selected} />
    </Suspense>
  );
}

/** The visitor's language comes from the zooka_lang cookie, as on every other public page. */
async function StudioWithLang({
  section,
}: {
  section: Parameters<typeof Studio>[0]["section"];
}) {
  return <Studio key={section} lang={await getLang()} section={section} />;
}
