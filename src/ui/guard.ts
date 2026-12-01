/**
 * The review panel and the inline card live in the job site's page, next to its scripts. Two
 * rules keep those scripts out: the shadow roots are closed (the page can't read drafts or
 * click our buttons through `host.shadowRoot`), and buttons only react to real clicks
 * (`isTrusted`), never to events a page script dispatches.
 *
 * Both switches below are compile-time constants (esbuild `define`, vitest `define`), never
 * globals read at run time: a page can create globals in the content script's world through
 * named elements (`<div id="__AF_TEST__">`), which would otherwise turn the protection off.
 *  - __AF_BENCH__: the benchmark build opens the roots so Playwright can find the buttons
 *    (its clicks are real, so the isTrusted check stays on).
 *  - __AF_TEST__: unit tests (jsdom clicks are synthetic). Always false in extension builds.
 */
declare const __AF_BENCH__: boolean;
declare const __AF_TEST__: boolean;

let testing = __AF_TEST__ === true;

/** Unit tests only: turn the test allowance off to check production behaviour. No effect in builds. */
export function setTestMode(on: boolean) {
  if (__AF_TEST__ === true) testing = on;
}

export function shadowMode(): ShadowRootMode {
  return __AF_BENCH__ === true || testing ? "open" : "closed";
}

/** Wrap a UI handler so only the person's own input runs it. */
export function userOnly<E extends Event>(fn: (e: E) => void): (e: E) => void {
  return (e: E) => {
    if (e.isTrusted || testing) fn(e);
  };
}

/** Whether an event is the person's own input (what `userOnly` lets through). */
export function isUserEvent(e: Event): boolean {
  return e.isTrusted || testing;
}
