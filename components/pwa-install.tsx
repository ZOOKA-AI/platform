"use client";

import { Download, X } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { Lang } from "@/lib/i18n";

type Prompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const InstallContext = createContext<{
  installed: boolean;
  request: () => Promise<"guide" | "accepted" | "dismissed">;
}>({ installed: false, request: () => Promise.resolve("guide") });

export function PwaInstallProvider({ children }: { children: ReactNode }) {
  const deferred = useRef<Prompt | null>(null);
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const display = window.matchMedia(
      "(display-mode: standalone), (display-mode: fullscreen), (display-mode: window-controls-overlay)"
    );
    const sync = () =>
      setInstalled(
        display.matches ||
          (navigator as Navigator & { standalone?: boolean }).standalone ===
            true
      );
    const done = () => {
      deferred.current = null;
      setInstalled(true);
    };
    const offer = (event: Event) => {
      const candidate = event as Prompt;
      if (typeof candidate.prompt !== "function" || !candidate.userChoice) {
        return;
      }
      if (document.querySelector("[data-install-zooka]")) {
        event.preventDefault();
      }
      deferred.current = candidate;
    };
    sync();
    display.addEventListener?.("change", sync);
    window.addEventListener("appinstalled", done);
    window.addEventListener("beforeinstallprompt", offer);
    return () => {
      display.removeEventListener?.("change", sync);
      window.removeEventListener("appinstalled", done);
      window.removeEventListener("beforeinstallprompt", offer);
      deferred.current = null;
    };
  }, []);
  const request = async () => {
    const prompt = deferred.current;
    if (!prompt) {
      return "guide" as const;
    }
    deferred.current = null;
    try {
      await prompt.prompt();
      return (await prompt.userChoice).outcome;
    } catch {
      return "guide" as const;
    }
  };
  return (
    <InstallContext.Provider value={{ installed, request }}>
      {children}
    </InstallContext.Provider>
  );
}

export function AppOptions({ lang }: { lang: Lang }) {
  const { installed, request } = useContext(InstallContext);
  const ar = lang === "ar";
  const labelId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState(false);
  async function install() {
    if (busy) {
      return;
    }
    setBusy(true);
    const state = await request();
    setBusy(false);
    if (state === "guide" && !dialog.current?.open) {
      dialog.current?.showModal();
    }
    setAccepted(state === "accepted");
  }
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs">
      {!installed && (
        <button
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 font-semibold hover:bg-cyan-500/20"
          data-install-zooka=""
          disabled={busy}
          onClick={install}
          type="button"
        >
          <Download aria-hidden="true" className="size-4" />
          {ar ? "تثبيت التطبيق" : "Install app"}
        </button>
      )}
      <Link
        className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
        href="/changelog"
      >
        {ar ? "ما الجديد؟" : "What's new?"}
      </Link>
      <Link
        className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
        href="/blog#releases"
      >
        {ar ? "أرشيف الإصدارات" : "Release archive"}
      </Link>
      {accepted && !installed && (
        <span role="status">
          {ar ? "تابع التثبيت في المتصفح." : "Continue in your browser."}
        </span>
      )}
      <dialog
        aria-labelledby={labelId}
        className="bg-background text-foreground m-auto w-[min(92vw,28rem)] rounded-2xl border p-5 text-start text-sm shadow-xl backdrop:bg-black/55"
        dir={ar ? "rtl" : "ltr"}
        ref={dialog}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold" id={labelId}>
            {ar ? "تثبيت زوكا على جهازك" : "Install Zooka on your device"}
          </h2>
          <button
            aria-label={ar ? "إغلاق" : "Close"}
            className="grid size-11 place-items-center"
            onClick={() => dialog.current?.close()}
            type="button"
          >
            <X className="size-5" />
          </button>
        </div>
        <p className="mb-3 leading-7">
          {ar
            ? "على آيفون أو آيباد، افتح الموقع في Safari، واضغط «مشاركة»، ثم «إضافة إلى الشاشة الرئيسية»."
            : "On iPhone or iPad, open the site in Safari and choose Share, then Add to Home Screen."}
        </p>
        <p className="leading-7">
          {ar
            ? "على أندرويد أو الكمبيوتر، افتح قائمة المتصفح وابحث عن «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية». يختلف توفر الخيار حسب الجهاز والمتصفح."
            : "On Android or desktop, open your browser menu and look for Install app or Add to Home Screen. Availability varies by browser and device."}
        </p>
      </dialog>
    </div>
  );
}
