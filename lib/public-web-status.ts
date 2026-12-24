const CHECK_TIMEOUT_MS = 5000;

export async function checkPublicWebEndpoint(
  controller: AbortController
): Promise<boolean> {
  const timeout = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  try {
    const response = await fetch("/ping", {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: controller.signal,
    });
    return response.status === 200 && (await response.text()) === "pong";
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
