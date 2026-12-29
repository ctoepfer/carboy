/**
 * Tells an observer something that has already happened. What it throws is
 * reported and goes no further, so a UI error can never change what was saved
 * or what the session believes was saved.
 */
export function notifyObserver(notify: (() => void) | undefined, onError?: (error: unknown) => void): void {
  try {
    notify?.();
  } catch (error) {
    // Webviews have reportError (it reaches window's error handlers); Node has console.
    const host = globalThis as unknown as { reportError?: (e: unknown) => void; console?: { error(...a: unknown[]): void } };
    try {
      if (onError) onError(error);
      else if (host.reportError) host.reportError(error);
      else host.console?.error(error);
    } catch {
      // The reporter failed too. There's nobody left to tell.
    }
  }
}
