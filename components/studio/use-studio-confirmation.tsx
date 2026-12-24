"use client";

import { useEffect, useId, useRef, useState } from "react";
import styles from "./studio.module.css";

interface Confirmation {
  message: string;
  label: string;
  accept: () => void;
}

/** Keep the action in the click event so screen capture retains user activation. */
export function useStudioConfirmation(lang: "ar" | "en" = "ar") {
  const [pending, requestConfirmation] = useState<Confirmation | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  useEffect(() => {
    if (pending) {
      ref.current?.showModal();
    }
  }, [pending]);

  const confirmation = pending && (
    <dialog
      aria-labelledby={title}
      className={styles.modalBackdrop}
      dir={lang === "ar" ? "rtl" : "ltr"}
      lang={lang}
      onClose={() => requestConfirmation(null)}
      ref={ref}
    >
      <section className={styles.actionSheet}>
        <h2 className="mb-4 text-base break-words" id={title}>
          {pending.message}
        </h2>
        <div className={styles.transferActions}>
          <button
            className={styles.secondary}
            onClick={() => ref.current?.close()}
            type="button"
          >
            {lang === "ar" ? "إلغاء" : "Cancel"}
          </button>
          <button
            className={styles.primary}
            onClick={() => {
              if (ref.current?.open) {
                ref.current.close();
                pending.accept();
              }
            }}
            type="button"
          >
            {pending.label}
          </button>
        </div>
      </section>
    </dialog>
  );
  return { confirmation, requestConfirmation };
}
