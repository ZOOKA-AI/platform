// Never retry a payment, deployment or DNS write. Only poll readiness checks.
interface Step {
  code?: string;
  verified?: boolean;
  verifiedUrl?: string;
  domain?: string;
  state?: { version: number; pending?: boolean; history: string[] };
}
export async function launchRegistration(
  site: string,
  domain: string,
  version: number,
  send: (payload: object) => Promise<Step>,
  progress: (step: string) => void,
  pause: () => Promise<void> = () =>
    new Promise((resolve) => setTimeout(resolve, 5000))
) {
  const command = (action: string, v: number) =>
    send({ action: "SITE", id: site, command: { action, version: v } });
  const manage = (action: string) =>
    send({ action, projectId: site, domainName: domain });
  async function poll(read: () => Promise<Step>, pending: string[]) {
    for (let i = 0; i < 36; i++) {
      const result = await read();
      if (!pending.includes(result.code ?? "")) {
        return result;
      }
      await pause();
    }
    throw new Error("PENDING");
  }
  progress("DEPLOY");
  const deployed = await command("DEPLOY", version);
  if (deployed.code !== "SUBMITTED" || deployed.domain || !deployed.state) {
    throw new Error("DEPLOY");
  }
  const v = deployed.state.version;
  const ready = await poll(
    () => command("VERIFY", v),
    ["NOT_READY", "TLS_PENDING", "PROVIDER_UNCONFIRMED"]
  );
  if (ready.code !== "ONLINE" || ready.domain) {
    throw new Error("DEPLOY");
  }
  progress("DNS");
  const dns = await manage("INITIALIZE_DNS");
  if (dns.code !== "DNS_SUBMITTED") {
    throw new Error("DNS");
  }
  const linked = await poll(() => manage("LINK"), ["DNS_PENDING"]);
  if (!linked.verified || linked.domain !== domain) {
    throw new Error("LINK");
  }
  progress("TLS");
  const bound = await command("ROUTE", v);
  if (bound.code !== "TLS_PENDING" || bound.domain !== domain) {
    throw new Error("ROUTE");
  }
  const verified = await poll(
    () => command("VERIFY", v),
    ["NOT_READY", "TLS_PENDING", "PROVIDER_UNCONFIRMED"]
  );
  if (
    verified.code !== "ONLINE" ||
    verified.verifiedUrl !== `https://${domain}`
  ) {
    throw new Error("TLS");
  }
  return verified.verifiedUrl;
}
