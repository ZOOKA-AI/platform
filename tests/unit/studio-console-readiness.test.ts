import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { StudioConsole } from "@/components/studio-console";

it("offers a readiness recheck while probes are still unverified", () => {
  const html = renderToStaticMarkup(createElement(StudioConsole));
  expect(html).toContain("إعادة فحص المحركات");
  expect(html).toContain("بعض المحركات غير متاحة أو لم يكتمل فحصها");
});

it("offers browser WebM import and an explicit scene selection for video", () => {
  const html = renderToStaticMarkup(
    createElement(StudioConsole, { initialTab: "video" })
  );
  expect(html).toContain("video/webm");
  expect(html).toContain("ترتيب المشاهد");
  expect(html).toContain("ارفع صورة أو مقطع فيديو");
});
