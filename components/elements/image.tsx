import type { Experimental_GeneratedImage } from "ai";
import NextImage from "next/image";
import { cn } from "@/lib/utils";

export type ImageProps = Experimental_GeneratedImage & {
  className?: string;
  alt?: string;
};

/** Reserve the actual PNG ratio without decoding a whole generated image or chart. */
export function pngDimensions(base64: string) {
  if (!base64.startsWith("iVBORw0KGgo") || base64.length < 32) {
    return null;
  }
  try {
    const bytes = Uint8Array.from(atob(base64.slice(0, 32)), (c) =>
      c.charCodeAt(0)
    );
    const view = new DataView(bytes.buffer);
    if (view.getUint32(12) !== 0x49_48_44_52) {
      return null;
    }
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    return width && height && width <= 20_000 && height <= 20_000
      ? { width, height }
      : null;
  } catch {
    return null;
  }
}

export function Image({ base64, mediaType, className, alt }: ImageProps) {
  const size = pngDimensions(base64);
  return (
    <NextImage
      alt={alt ?? ""}
      className={cn(
        "h-auto w-auto max-w-full overflow-hidden rounded-md",
        className
      )}
      height={size?.height ?? 1024}
      loading="eager"
      src={`data:${mediaType};base64,${base64}`}
      unoptimized
      width={size?.width ?? 1024}
    />
  );
}
