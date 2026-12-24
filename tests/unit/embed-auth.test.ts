import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { LoginClient } from "@/app/(auth)/login/login-client";
import { EmbedAuth } from "@/app/embed/embed-auth";

const state = vi.hoisted(() => ({ mode: "register" }));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) =>
      react.useState(initial === "register" ? state.mode : initial),
  };
});
vi.mock("next/form", () => ({ default: "form" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("next-auth/react", () => ({ useSession: () => ({}) }));
vi.mock("@/app/(auth)/actions", () => ({ login: vi.fn(), register: vi.fn() }));
vi.mock("@/components/language-toggle", () => ({ LanguageToggle: () => null }));
vi.mock("@/components/toast", () => ({ toast: vi.fn() }));

it("offers the optional, masked code in embedded sign-in only", () => {
  state.mode = "register";
  expect(renderToStaticMarkup(createElement(EmbedAuth))).not.toContain(
    "factorCode"
  );
  state.mode = "login";
  const html = renderToStaticMarkup(createElement(EmbedAuth));
  expect(html).toContain("رمز التحقق بخطوتين إذا كان مفعّلًا");
  expect(html).toContain("رمز الاسترداد الذي يلغي التحقق بخطوتين");
  const input = html.match(/<input[^>]*name="factorCode"[^>]*>/)?.[0];
  expect(input).toContain('type="password"');
  expect(input).toContain('autoComplete="one-time-code"');
  expect(input).toContain('maxLength="32"');
  expect(input).not.toContain("required");
});

it.each(["ar", "en"] as const)(
  "keeps the code field and recovery warning on the main %s sign-in page",
  (lang) => {
    const html = renderToStaticMarkup(createElement(LoginClient, { lang }));
    expect(html).toContain(
      lang === "ar"
        ? "رمز الاسترداد الذي يلغي التحقق بخطوتين"
        : "recovery code (resets two-step verification)"
    );
    expect(html.match(/name="factorCode"/g)).toHaveLength(1);
  }
);
