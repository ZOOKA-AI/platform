"use client";

import { Copy, Share2 } from "lucide-react";
import { useRef, useState } from "react";
import type { Lang } from "@/lib/i18n";
import {
  type ProfileShareResult,
  requestProfileLink,
} from "@/lib/marketing/brand-profile-share";
import styles from "./brand-link-profile.module.css";

const statusCopy = {
  ar: {
    copied: "تم نسخ رابط البطاقة.",
    shared: "سُلّم الرابط إلى المشاركة.",
    cancelled: "أُلغيت المشاركة.",
    unavailable: "النسخ غير متاح؛ يمكنك تحديد الرابط ونسخه.",
    failed: "تعذرت العملية؛ يمكنك تحديد الرابط ونسخه.",
  },
  en: {
    copied: "Profile link copied.",
    shared: "Link handed to sharing.",
    cancelled: "Sharing canceled.",
    unavailable: "Copy is unavailable; select and copy the link.",
    failed: "Could not complete the action; select and copy the link.",
  },
} as const;

export function BrandProfileShare({
  lang,
  title,
  url,
}: {
  lang: Lang;
  title: string;
  url: string;
}) {
  const ar = lang === "ar";
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ProfileShareResult | null>(null);

  async function run(action: "copy" | "share") {
    if (running.current) {
      return;
    }
    running.current = true;
    setBusy(true);
    setResult(null);
    try {
      setResult(await requestProfileLink(navigator, action, url, title));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return (
    <div className={styles.share}>
      <div className={styles.shareRow}>
        <button
          aria-label={ar ? "نسخ رابط البطاقة" : "Copy profile link"}
          className={styles.toolButton}
          disabled={busy}
          onClick={() => run("copy")}
          type="button"
        >
          <Copy aria-hidden="true" size={18} />
          <span>{ar ? "نسخ" : "Copy"}</span>
        </button>
        <button
          aria-label={ar ? "مشاركة رابط البطاقة" : "Share profile link"}
          className={styles.toolButton}
          disabled={busy}
          onClick={() => run("share")}
          type="button"
        >
          <Share2 aria-hidden="true" size={18} />
          <span>{ar ? "مشاركة" : "Share"}</span>
        </button>
      </div>
      <p aria-live="polite" className={styles.shareStatus} role="status">
        {result ? statusCopy[lang][result] : ""}
      </p>
      {(result === "unavailable" || result === "failed") && (
        <input
          aria-label={ar ? "رابط البطاقة" : "Profile URL"}
          className={styles.manualLink}
          dir="ltr"
          onFocus={(event) => event.currentTarget.select()}
          readOnly
          value={url}
        />
      )}
    </div>
  );
}
