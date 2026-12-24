import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { renderMailBody } from "@/lib/mail/render-body";
import { stripAsciiControls } from "@/lib/text/ascii-controls";

function render(source: string) {
  return renderToStaticMarkup(renderMailBody(source));
}

it("preserves entity decoding, safe link destinations, and Arabic tables", () => {
  const result = render(
    '<p>مرحبًا &amp; أهلاً<br>بك</p><table><tr><td colspan="2">بيانات</td></tr></table><a href="https://example.org/?a=1&amp;b=2" title="A &amp; B">عرض</a>'
  );
  expect(result).toContain("مرحبًا &amp; أهلاً<br/>بك");
  expect(result).toMatch(/colspan="2"/i);
  expect(result).toContain('href="https://example.org/?a=1&amp;b=2"');
  expect(result).toContain('rel="noopener noreferrer nofollow"');
  expect(result).toContain('target="_blank"');
  expect(result).toContain('title="A &amp; B"');
});
it("drops tracking images and active markup, including inherited property names", () => {
  const result = render(
    '<constructor>safe</constructor><img src="https://example.org/pixel"><script>unsafe()</script><a href="javascript:bad()" onclick="bad()">plain</a>'
  );
  expect(result).toBe("safe<a>plain</a>");
});
it("keeps encoded tags as literal text, including in the deep nesting fallback", () => {
  const result = render(
    `${"<div>".repeat(90)}&lt;b&gt;test&lt;/b&gt;${"</div>".repeat(90)}`
  );
  expect(result).toBe("&lt;b&gt;test&lt;/b&gt;");
});
it("strips ASCII controls without changing Arabic, emoji or spaces", () => {
  const ascii = Array.from({ length: 128 }, (_, code) =>
    String.fromCharCode(code)
  ).join("");
  expect(stripAsciiControls(`${ascii}مرحبا ✨`)).toBe(
    `${ascii.slice(32, 127)}مرحبا ✨`
  );
});
