import { NextResponse } from "next/server";

/**
 * Masked WhatsApp entry point.
 *
 * The support number is configured in the deployment environment and kept
 * out of the website markup. The redirect opens the official WhatsApp chat.
 *
 * If the variable is missing we send the visitor to the contact page instead
 * of shipping a broken link.
 */
const DEFAULT_PREFILL = "مرحبًا، عايز أعرف باقات ZOOKA-AI والتسعير.";
const PARTNERSHIP_PREFILL = {
  ar: "مرحبًا، أود مناقشة شراكة مع زوكا.\nالاسم:\nالشركة أو النشاط:\nفكرة التعاون:",
  en: "Hello, I would like to discuss a partnership with ZOOKA AI.\nName:\nCompany or business:\nCollaboration idea:",
};

export function GET(request: Request) {
  const digits = (process.env.SUPPORT_WHATSAPP_PHONE || "").replace(
    /[^0-9]/g,
    ""
  );
  if (!digits) {
    return NextResponse.redirect("https://zooka-ai.com/contact", 302);
  }
  const params = new URL(request.url).searchParams;
  let prefill = DEFAULT_PREFILL;
  if (params.get("intent") === "partnership") {
    const lang = params.get("lang") === "en" ? "en" : "ar";
    prefill = PARTNERSHIP_PREFILL[lang];
  }
  return NextResponse.redirect(
    `https://wa.me/${digits}?text=${encodeURIComponent(prefill)}`,
    302
  );
}
