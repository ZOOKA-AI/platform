import type { Metadata } from "next";
import { Suspense } from "react";
import { safeCallbackPath } from "@/lib/auth/safe-callback";
import { phoneLoginEnabled } from "@/lib/auth/sms";
import { getLang } from "@/lib/i18n";
import {
  facebookLoginEnabled,
  googleLoginEnabled,
  microsoftLoginEnabled,
} from "../auth";
import { LoginClient } from "./login-client";

export const metadata: Metadata = {
  title: "تسجيل الدخول",
};

export default function Page({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string | string[];
    registered?: string | string[];
    verify?: string | string[];
    callbackUrl?: string | string[];
  }>;
}) {
  return (
    <Suspense fallback={null}>
      <LoginPage searchParams={searchParams} />
    </Suspense>
  );
}

async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string | string[];
    registered?: string | string[];
    verify?: string | string[];
    callbackUrl?: string | string[];
  }>;
}) {
  const lang = await getLang();
  const { error, registered, verify, callbackUrl } = await searchParams;
  const returnTo =
    safeCallbackPath(typeof callbackUrl === "string" ? callbackUrl : null) ===
    null
      ? "/workspace/home"
      : (callbackUrl as string);
  return (
    <LoginClient
      callbackUrl={returnTo}
      facebookEnabled={facebookLoginEnabled}
      googleEnabled={googleLoginEnabled}
      hasAuthError={Boolean(error)}
      justRegistered={Boolean(registered)}
      lang={lang}
      microsoftEnabled={microsoftLoginEnabled}
      phoneEnabled={phoneLoginEnabled}
      verifyState={typeof verify === "string" ? verify : undefined}
    />
  );
}
