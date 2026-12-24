import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/**
 * The iOS home-screen icon is the approved ZOOKA-AI logo, the same file every
 * other surface uses. It used to be drawn in code, which is how the site ended
 * up with four different icons at once.
 */
export default async function Icon() {
  const file = await readFile(
    join(process.cwd(), "public/brand/apple-touch-icon-180.png")
  );
  return new Response(new Uint8Array(file), {
    headers: {
      "content-type": contentType,
      "cache-control": "public, max-age=86400",
    },
  });
}
