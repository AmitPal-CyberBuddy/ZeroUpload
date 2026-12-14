import { beforeEach, describe, expect, it } from 'vitest';
import type { NavigateFunction } from 'react-router-dom';
import {
  FIXTURES_PATH,
  isFixturesPath,
  recordRoute,
  resetModeSwitch,
  returnToFileTools,
} from '../src/lib/modeSwitch';

/**
 * The header's File Tools segment has one job: return the reader to exactly
 * where they were. Routing handles Back/Forward on its own; this module owns
 * the two cases routing cannot answer — restoring the previous entry when the
 * fixture visit came from inside the app, and picking a safe in-site route
 * when it did not (a direct load has no previous entry, and Back would leave
 * the site).
 */

function mockNavigate() {
  const calls: Array<number | string> = [];
  const navigate = ((to: number | string) => {
    calls.push(to);
  }) as unknown as NavigateFunction;
  return { calls, navigate };
}

beforeEach(() => {
  resetModeSwitch();
});

describe('isFixturesPath', () => {
  it('matches the route itself and its children only', () => {
    expect(isFixturesPath(FIXTURES_PATH)).toBe(true);
    expect(isFixturesPath('/test-fixtures')).toBe(true);
    expect(isFixturesPath('/test-fixtures/deep/link/')).toBe(true);
    expect(isFixturesPath('/tools/')).toBe(false);
    expect(isFixturesPath('/')).toBe(false);
    // A prefix match would wrongly claim a differently-named route.
    expect(isFixturesPath('/test-fixtures-history/')).toBe(false);
  });
});

describe('returnToFileTools', () => {
  it('goes back through history when the visit came from inside the app', () => {
    recordRoute('/tools/merge-pdf/');
    recordRoute('/test-fixtures/');
    const { calls, navigate } = mockNavigate();

    returnToFileTools(navigate);
    expect(calls).toEqual([-1]);
  });

  it('falls back to the catalogue on a direct load of the fixture route', () => {
    recordRoute('/test-fixtures/');
    const { calls, navigate } = mockNavigate();

    returnToFileTools(navigate);
    expect(calls).toEqual(['/tools/']);
  });

  it('remembers the last file-tools place for a later direct visit', () => {
    recordRoute('/tools/pdf-compressor/');
    // Leave and come back — a full page load resets module state, but a
    // client-side round trip keeps it, and the last real place still counts.
    recordRoute('/tools/');
    recordRoute('/test-fixtures/');
    const { calls, navigate } = mockNavigate();

    returnToFileTools(navigate);
    expect(calls).toEqual([-1]);
  });

  it('forgets everything after a reset', () => {
    recordRoute('/tools/merge-pdf/');
    recordRoute('/test-fixtures/');
    resetModeSwitch();
    const { calls, navigate } = mockNavigate();

    returnToFileTools(navigate);
    expect(calls).toEqual(['/tools/']);
  });

  it('does not treat a file-tools visit as internal after returning', () => {
    recordRoute('/tools/merge-pdf/');
    recordRoute('/test-fixtures/');
    // The reader pressed File Tools (history -1) and is back on the tool;
    // the next fixture visit is internal again only if a place was recorded.
    recordRoute('/tools/merge-pdf/');
    recordRoute('/test-fixtures/');
    const { calls, navigate } = mockNavigate();

    returnToFileTools(navigate);
    expect(calls).toEqual([-1]);
  });
});
