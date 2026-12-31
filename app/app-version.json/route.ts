import { connection } from "next/server";
import { releaseVersion } from "@/lib/platform/release-version";

export async function GET() {
  await connection();
  return Response.json(
    { version: releaseVersion() },
    { headers: { "Cache-Control": "no-store" } }
  );
}
