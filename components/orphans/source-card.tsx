import type { MouseEvent } from "react";
import { z } from "zod";
import {
  type PublicOrphansBinding,
  trustedOrphansParent,
} from "@/lib/orphans/widget-transport";

const hosts = {
  quranenc: "quranenc.com",
  hadeethenc: "hadeethenc.com",
  islamhouse: "islamhouse.com",
} as const;
const names = {
  quranenc: "QuranEnc",
  hadeethenc: "HadeethEnc",
  islamhouse: "IslamHouse",
} as const;
function official(url: string, host: string) {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname === host &&
      !parsed.port &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}
export const sourceRecord = z
  .object({
    provider: z.enum(["quranenc", "hadeethenc", "islamhouse"]),
    id: z.string().min(1),
    kind: z.enum(["quran_translation", "hadith", "article"]),
    language: z.string().min(1),
    title: z.string(),
    text: z.string().min(1),
    exactText: z.literal(true),
    originalText: z.string().optional(),
    footnotes: z.string().optional(),
    metadata: z.record(z.string(), z.string()).optional(),
    sourceUrl: z.url(),
    version: z.string().min(1),
    attribution: z.object({
      publisher: z.string().min(1),
      translator: z.string().optional(),
      rightsUrl: z.url(),
    }),
  })
  .refine(
    (record) =>
      official(record.sourceUrl, hosts[record.provider]) &&
      (official(record.attribution.rightsUrl, hosts[record.provider]) ||
        official(record.attribution.rightsUrl, "creativecommons.org"))
  );
function openReference(
  event: MouseEvent<HTMLAnchorElement>,
  binding: PublicOrphansBinding
) {
  const parentOrigin = trustedOrphansParent(binding);
  if (!parentOrigin) {
    return;
  }
  event.preventDefault();
  window.parent.postMessage(
    { type: "zooka:orphans:reference", url: event.currentTarget.href },
    parentOrigin
  );
}
export function SourceCard({
  record,
  ar,
  binding = null,
}: {
  record: z.infer<typeof sourceRecord>;
  ar: boolean;
  binding?: PublicOrphansBinding;
}) {
  const literal = "whitespace-pre-wrap break-words [unicode-bidi:plaintext]";
  return (
    <article
      className="notranslate bg-background space-y-3 rounded-lg border p-4"
      translate="no"
    >
      <h3 className="font-semibold" dir="auto">
        {record.title}
      </h3>
      {record.originalText && record.originalText !== record.text && (
        <p className={literal} dir="rtl" lang="ar">
          {record.originalText}
        </p>
      )}
      <p className={literal} dir="auto" lang={record.language}>
        {record.text}
      </p>
      {record.footnotes && (
        <section>
          <h4>{ar ? "الحواشي" : "Footnotes"}</h4>
          <p className={literal} dir="auto">
            {record.footnotes}
          </p>
        </section>
      )}
      {record.metadata && (
        <dl>
          {Object.entries(record.metadata).map(([label, value]) => (
            <div key={label}>
              <dt dir="auto">{label}</dt>
              <dd className={literal} dir="auto">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 text-sm">
        <dt>{ar ? "المصدر" : "Source"}</dt>
        <dd>
          {names[record.provider]} · <bdi>{record.id}</bdi>
        </dd>
        <dt>{ar ? "الإصدار" : "Version"}</dt>
        <dd>
          <bdi>{record.version}</bdi>
        </dd>
        <dt>{ar ? "الناشر" : "Publisher"}</dt>
        <dd dir="auto">{record.attribution.publisher}</dd>
        {record.attribution.translator && (
          <>
            <dt>{ar ? "الترجمة" : "Translator"}</dt>
            <dd dir="auto">{record.attribution.translator}</dd>
          </>
        )}
      </dl>
      <p className="text-xs break-all" dir="ltr">
        <a
          className="underline"
          href={record.sourceUrl}
          onClick={(event) => openReference(event, binding)}
        >
          {record.sourceUrl}
        </a>
      </p>
      <a
        className="text-sm underline"
        href={record.attribution.rightsUrl}
        onClick={(event) => openReference(event, binding)}
      >
        {ar ? "شروط المصدر" : "Source terms"}
      </a>
    </article>
  );
}
