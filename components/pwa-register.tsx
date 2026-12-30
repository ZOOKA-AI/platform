import { Suspense } from "react";
import { PwaUpdateClient } from "@/components/pwa-update-client";
import { getLang } from "@/lib/i18n";
import { releaseVersion } from "@/lib/platform/release-version";

async function LocalizedPwaRegister() {
  return <PwaUpdateClient lang={await getLang()} version={releaseVersion()} />;
}

export function PwaRegister() {
  return (
    <Suspense fallback={null}>
      <LocalizedPwaRegister />
    </Suspense>
  );
}
