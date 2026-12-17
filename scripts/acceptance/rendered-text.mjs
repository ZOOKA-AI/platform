/**
 * Read exactly one rendered body. textContent also includes hidden UI and
 * script text, which would invalidate the customer-facing acceptance checks.
 */
export async function renderedBodyText(page) {
  const body = page.locator("body");
  await body.waitFor({ state: "attached" });
  const texts = await body.allInnerTexts();
  if (texts.length !== 1 || typeof texts[0] !== "string") {
    throw new Error("Expected one rendered HTML body for the acceptance check");
  }
  return texts[0];
}
