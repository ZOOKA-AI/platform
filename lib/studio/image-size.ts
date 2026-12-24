/**
 * Image dimensions read from the file header, without ffprobe.
 *
 * A serverless function has no ffmpeg binary, so an image measured only with ffprobe is marked failed
 * and can never be opened. PNG, JPEG and WebP declare their size in the first bytes; reading it here is
 * exact, cheap, and still refuses a file whose header does not match its declared type.
 */

export interface ImageSize {
  width: number;
  height: number;
}

function png(bytes: Buffer): ImageSize | null {
  if (bytes.length < 24) {
    return null;
  }
  if (
    bytes.readUInt32BE(0) !== 0x89_50_4e_47 ||
    bytes.readUInt32BE(4) !== 0x0d_0a_1a_0a
  ) {
    return null;
  }
  if (bytes.toString("ascii", 12, 16) !== "IHDR") {
    return null;
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function jpeg(bytes: Buffer): ImageSize | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      return null;
    }
    const marker = bytes[offset + 1];
    // Fill bytes and stand-alone markers carry no length.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (
      marker === 0xd8 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      offset += 2;
      continue;
    }
    const length = bytes.readUInt16BE(offset + 2);
    if (length < 2) {
      return null;
    }
    // Start-of-frame markers: C0–CF except DHT (C4), JPG (C8) and DAC (CC).
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      return {
        height: bytes.readUInt16BE(offset + 5),
        width: bytes.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + length;
  }
  return null;
}

function webp(bytes: Buffer): ImageSize | null {
  if (bytes.length < 30) {
    return null;
  }
  if (
    bytes.toString("ascii", 0, 4) !== "RIFF" ||
    bytes.toString("ascii", 8, 12) !== "WEBP"
  ) {
    return null;
  }
  const chunk = bytes.toString("ascii", 12, 16);
  if (chunk === "VP8X") {
    return {
      width: 1 + bytes.readUIntLE(24, 3),
      height: 1 + bytes.readUIntLE(27, 3),
    };
  }
  if (chunk === "VP8 ") {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return null;
    }
    return {
      width: bytes.readUInt16LE(26) & 0x3f_ff,
      height: bytes.readUInt16LE(28) & 0x3f_ff,
    };
  }
  if (chunk === "VP8L") {
    if (bytes[20] !== 0x2f) {
      return null;
    }
    const bits = bytes.readUInt32LE(21);
    return {
      width: (bits & 0x3f_ff) + 1,
      height: ((bits >> 14) & 0x3f_ff) + 1,
    };
  }
  return null;
}

/** The size declared by the header, or null when the bytes are not the declared image type. */
export function readImageSize(
  bytes: Buffer,
  mimeType: string
): ImageSize | null {
  const type = mimeType.toLowerCase().split(";")[0].trim();
  const size =
    type === "image/png"
      ? png(bytes)
      : type === "image/jpeg"
        ? jpeg(bytes)
        : type === "image/webp"
          ? webp(bytes)
          : null;
  if (
    !size ||
    size.width < 1 ||
    size.height < 1 ||
    size.width > 20_000 ||
    size.height > 20_000
  ) {
    return null;
  }
  return size;
}
