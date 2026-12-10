/**
 * Serialises structured data for a <script type="application/ld+json"> tag.
 *
 * JSON.stringify does not escape "<", so a value containing "</script>" would end
 * the tag early and whatever followed would run as HTML. Escaping <, > and & as
 * < / > / & (and the JS line separators) keeps the JSON identical
 * for parsers while making early termination impossible.
 */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
