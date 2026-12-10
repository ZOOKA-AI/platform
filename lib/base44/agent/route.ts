/**
 * Compatibility exports for the original library entry point. Keep the tenant
 * wrapper, quota reservations and safe error policy in the deployed route so
 * callers cannot drift onto a second implementation.
 */
export { GET, POST } from "@/app/api/base44/agent/route";
