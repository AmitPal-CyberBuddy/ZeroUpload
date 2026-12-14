/**
 * "Download all as ZIP" — the exact-name path.
 *
 * Individual browser downloads get sanitised by the browser; the bundle does
 * not. Entry names are the fixture names verbatim (including traversal-style
 * and control characters), because a manifest whose archive disagrees with its
 * rows is worthless as evidence. The archive carries the same caps as every
 * other generated archive and is never extracted here.
 */

import { FIXTURE_LIMITS, FixtureLimitError } from './limits';
import { packZip } from './templates/pack';
import { bundleNamesFor } from './manifest';
import type { GeneratedFixture } from './types';

export function bundleFixtures(fixtures: readonly GeneratedFixture[]): Uint8Array {
  if (fixtures.length === 0) {
    throw new FixtureLimitError('There is nothing to bundle.', 'Generate fixtures first.');
  }
  if (fixtures.length > FIXTURE_LIMITS.maxFilesPerRun) {
    throw new FixtureLimitError(
      `Cannot bundle ${fixtures.length} files; the cap is ${FIXTURE_LIMITS.maxFilesPerRun}.`,
      'Generate a smaller run.',
    );
  }
  const names = bundleNamesFor(fixtures);
  let total = 0;
  const files: Record<string, Uint8Array> = {};
  for (let i = 0; i < fixtures.length; i += 1) {
    const fixture = fixtures[i];
    total += fixture.size;
    if (total > FIXTURE_LIMITS.maxTotalBytes) {
      throw new FixtureLimitError(
        `The bundle would exceed the ${FIXTURE_LIMITS.maxTotalBytes} byte run cap.`,
        'Generate a smaller run.',
      );
    }
    files[names[i]] = fixture.bytes;
  }
  // Store-only: the fixtures are already compressed where they are images or
  // archives, and storing keeps the bundle a byte-faithful container.
  return packZip(files, 0);
}

/** Human label for the bundle download. */
export function bundleFileName(generatedAt: Date = new Date()): string {
  const stamp = generatedAt.toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return `zeroupload-fixtures-${stamp}.zip`;
}
