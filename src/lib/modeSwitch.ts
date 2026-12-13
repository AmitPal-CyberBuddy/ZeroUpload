/**
 * Which mode the header is in, and how "File Tools" gets back.
 *
 * Pentester Mode is a real route, so Back and Forward already work. This
 * module exists for the one case routing cannot answer: the header's
 * *File Tools* segment has to return the reader to exactly where they were
 * when they pressed *Pentester Mode* — which is history's previous entry —
 * but only if they actually came from inside the app. A direct load of
 * `/test-fixtures/` has no previous entry, and Back would leave the site.
 *
 * The state is module-level on purpose: it survives the route change the way
 * a "where did I come from" note would, without putting it in the URL or in
 * storage (a stored path would outlive the session and lie about it).
 */

import type { NavigateFunction } from 'react-router-dom';

/** Canonical fixture-workspace path. */
export const FIXTURES_PATH = '/test-fixtures/';

export function isFixturesPath(pathname: string): boolean {
  // Exact route or a child of it — not `startsWith('/test-fixtures')`, which
  // would also claim a future route like `/test-fixtures-history/`.
  return pathname === '/test-fixtures' || pathname.startsWith('/test-fixtures/');
}

/** The last non-fixture path seen in this session, for the direct-entry case. */
let priorFilePath: string | null = null;
/** True when the current fixture visit was reached from inside the app. */
let cameFromInternal = false;

/**
 * Called on every route change. Records where file-tools mode was, and
 * whether the fixture route was entered from it.
 */
export function recordRoute(pathname: string): void {
  if (isFixturesPath(pathname)) {
    cameFromInternal = priorFilePath !== null;
    return;
  }
  priorFilePath = pathname;
  cameFromInternal = false;
}

/**
 * The *File Tools* segment's action: back through history when the reader
 * came from the app (restoring their exact place and scroll), otherwise a
 * safe route inside the site.
 */
export function returnToFileTools(navigate: NavigateFunction): void {
  if (cameFromInternal) {
    navigate(-1);
    return;
  }
  navigate(priorFilePath ?? '/tools/');
}

/** Test hook: forget the session's route memory. */
export function resetModeSwitch(): void {
  priorFilePath = null;
  cameFromInternal = false;
}
