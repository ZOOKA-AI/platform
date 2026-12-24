import { readFileSync } from "node:fs";

const catalog = JSON.parse(
  readFileSync(
    new URL(
      "../../docs/registry/EGYPT_INTEGRATIONS_REGISTRY.json",
      import.meta.url
    ),
    "utf8"
  )
);

const referrals = [
  { match: /شكوي|شكاوي/u, id: "government-complaints" },
  { match: /توكيل.{0,24}(?:قضايا|عام)/u, id: "digital-egypt" },
  { match: /(?:رخصه|ترخيص).{0,24}محل/u, id: "public-local-services" },
  { match: /فرص عمل|شغلني|وظائف/u, id: "labour-jobs" },
];

const query = process.argv
  .slice(2)
  .join(" ")
  .normalize("NFKC")
  .replace(/[\u064B-\u065F\u0640]/gu, "")
  .replace(/[أإآ]/gu, "ا")
  .replace(/ى/gu, "ي")
  .replace(/ة/gu, "ه")
  .replace(/\s+/gu, " ")
  .trim();

const match = referrals.find(({ match: pattern }) => pattern.test(query));
const record = catalog.records.find(
  (entry) => entry.id === match?.id && entry.access === "official-referral"
);

const output = record
  ? {
      outcome: "official-referral",
      id: record.id,
      authority: record.authority,
      url: record.url,
      evidence: record.evidence,
      checkedAt: catalog.asOf,
      verification: record.publicCheck,
      transactionEnabled: false,
      helpPhone: record.helpPhone,
      guidance: record.acceptanceLimit,
    }
  : {
      outcome: "unverified",
      checkedAt: catalog.asOf,
      transactionEnabled: false,
      guidance: "الطلب يحتاج تحديد خدمة أو تحققًا من الجهة الرسمية.",
    };

process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
