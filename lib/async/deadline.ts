/** Raised when work does not settle in time; carries the label so the log names what was slow. */
export class DeadlineExceeded extends Error {
  readonly label: string;
  readonly ms: number;
  constructor(label: string, ms: number) {
    super(`${label} did not settle within ${ms}ms`);
    this.label = label;
    this.ms = ms;
    this.name = "DeadlineExceeded";
  }
}

/**
 * Settles with the work's own result, or rejects with DeadlineExceeded after `ms`.
 *
 * The work itself is not cancelled (a pending query cannot be), but the caller stops waiting, so a
 * page renders an error state instead of streaming until the function's 300-second limit.
 */
export async function withDeadline<T>(
  work: Promise<T>,
  ms: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          console.error("deadline exceeded", label, ms);
          reject(new DeadlineExceeded(label, ms));
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
