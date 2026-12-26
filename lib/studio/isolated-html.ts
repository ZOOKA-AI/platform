/** Sandbox denies scripts/forms/popups; CSP additionally prevents network exfiltration. */
export function isolatedHtml(html: string) {
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'">${html.replace(/<!doctype[^>]*>/gi, "")}`;
}
