import { SITE_URL } from "@/lib/site";

interface ProfileShareNavigator {
  clipboard?: { writeText: (text: string) => Promise<void> };
  share?: (payload: { title: string; url: string }) => Promise<void>;
}

export type ProfileShareResult =
  "copied" | "shared" | "cancelled" | "unavailable" | "failed";

/** No tokens, arbitrary locations or private URLs are passed to the system share sheet. */
export function isPublicProfileUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      value === SITE_URL + url.pathname &&
      url.origin === SITE_URL &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password &&
      /^(?:\/social|\/links\/(?:royal|abrar|quran|zekr))$/.test(url.pathname)
    );
  } catch {
    return false;
  }
}

/** Called only from explicit user clicks. A platform fallback is a copy, not a claimed share. */
export async function requestProfileLink(
  browser: ProfileShareNavigator,
  action: "copy" | "share",
  url: string,
  title: string
): Promise<ProfileShareResult> {
  if (!isPublicProfileUrl(url)) {
    return "failed";
  }
  if (action === "share" && typeof browser.share === "function") {
    try {
      await browser.share({ title, url });
      return "shared";
    } catch (error) {
      return error instanceof Error && error.name === "AbortError"
        ? "cancelled"
        : "failed";
    }
  }
  try {
    if (typeof browser.clipboard?.writeText !== "function") {
      return "unavailable";
    }
    await browser.clipboard.writeText(url);
    return "copied";
  } catch {
    return "failed";
  }
}
