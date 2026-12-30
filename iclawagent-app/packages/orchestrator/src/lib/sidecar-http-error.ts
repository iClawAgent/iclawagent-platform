/**
 * Thrown when the sidecar itself answered with a non-2xx HTTP status — the
 * container is reachable and up; the failure is an HTTP-level fault (bad
 * admin token, malformed request, sidecar 5xx), not a down instance. Lets
 * callers distinguish "sidecar responded with an error" from transport/exec
 * failures where the container is most likely down (Edge 5b).
 */
export class SidecarHttpError extends Error {
  readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "SidecarHttpError";
    this.statusCode = statusCode;
  }
}
