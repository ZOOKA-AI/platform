import { writeFileSync } from "node:fs";
import { renderExport } from "@/lib/export";

const blocks = [
  {
    type: "heading" as const,
    text: "تقرير الأداء الأسبوعي",
    level: 1 as const,
  },
  {
    type: "paragraph" as const,
    text: "نمو الطلبات 15% في دبي خلال أسبوع واحد.",
  },
  { type: "bullets" as const, items: ["تحليل المنافسين", "حملة إنستغرام"] },
  {
    type: "table" as const,
    headers: ["البند", "التكلفة"],
    rows: [["إعلانات", "1200"]],
  },
];
for (const format of ["docx", "pdf", "xlsx"] as const) {
  const out = await renderExport(format, {
    title: "تقرير الأداء",
    direction: "rtl",
    blocks,
  });
  writeFileSync(`/tmp/out.${format}`, out.buffer);
  console.log(format, out.buffer.byteLength, out.filename);
}
