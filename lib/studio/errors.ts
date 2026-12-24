/** The studio's one error type: a stable code the routes map to an HTTP status, plus a detail. */
export class StudioError extends Error {
  readonly code: string;
  readonly detail: string | null;
  jobId?: string;

  constructor(code: string, detail: string | null = null) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}
