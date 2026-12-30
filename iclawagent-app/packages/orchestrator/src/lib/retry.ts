/**
 * Package-local retry helper for transient async failures.
 * Not promoted to packages/shared — single-use (health re-seed path).
 *
 * @param fn - Async function to attempt.
 * @param attempts - Total number of attempts (default 3).
 * @param delayMs - Delay between attempts in ms (default 1000).
 * @returns Resolved value of fn on success; throws the last error after all attempts.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  attempts = 3,
  delayMs = 1000,
): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (i < attempts - 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError;
}
