/** Scope the scanner's camera to its visible lifetime, including late permission. */
export function stopQrCapture(
  stream: Pick<MediaStream, "getTracks"> | null | undefined
) {
  for (const track of stream?.getTracks() ?? []) {
    track.stop();
  }
}

export function boundedQrDimensions(
  width: number,
  height: number,
  limit = 960
) {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  const scale = Math.min(1, limit / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
