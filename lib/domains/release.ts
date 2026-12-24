import "server-only";

// ORD-040 requires separate review before enabling each external write.
// Quotes cannot cap a registrar debit. Hosting can consume paid quota and
// initializing a DNS zone can replace records. Production alone grants none.
const reviewed = {
  orders: false,
  hosting: false,
  dns: false,
} as const;

export function domainWriteAccess() {
  const production = process.env.VERCEL_ENV === "production";
  return {
    orders: production && reviewed.orders,
    hosting: production && reviewed.hosting,
    dns: production && reviewed.dns,
  };
}
