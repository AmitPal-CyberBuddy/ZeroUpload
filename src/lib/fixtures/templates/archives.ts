/**
 * Bounded fixture archives.
 *
 * Archives are the one fixture class that can hurt the machine generating it,
 * so every cap in `FIXTURE_LIMITS.archive` is checked *before* allocation and
 * the compression ratio is measured *after* the build. Entry names are kept
 * verbatim (traversal-style names are the fixture), which is safe here: these
 * archives are never extracted by this app — they are handed to the tester to
 * upload.
 */

import { FIXTURE_LIMITS, FixtureLimitError, nameSegmentBytes } from '../limits';
import { packZip, strToU8 } from './pack';

export interface FixtureZipOptions {
  names: 'plain' | 'traversal';
  /** Entries in the innermost archive. */
  entries: number;
  /** Nesting depth: 1 = flat. */
  depth: number;
  /** Zero padding appended to each entry — the compression-ratio lever. */
  padBytes: number;
  canary?: string;
}

function entryName(style: 'plain' | 'traversal', index: number): string {
  const n = String(index + 1).padStart(3, '0');
  if (style === 'plain') return `entry-${n}.txt`;
  // The two traversal dialects plus a same-directory dot-dot form.
  const forms = [`../../entry-${n}.txt`, `..\\..\\entry-${n}.txt`, `sub/../../entry-${n}.txt`];
  return forms[index % forms.length];
}

function assertArchiveLimits(options: FixtureZipOptions): void {
  const caps = FIXTURE_LIMITS.archive;
  if (options.entries < 1 || options.entries > caps.maxEntries) {
    throw new FixtureLimitError(
      `An archive fixture needs 1 to ${caps.maxEntries} entries; got ${options.entries}.`,
      'Lower the entry count.',
    );
  }
  if (options.depth < 1 || options.depth > caps.maxDepth) {
    throw new FixtureLimitError(
      `Nesting depth must be 1 to ${caps.maxDepth}; got ${options.depth}.`,
      'Lower the nesting depth.',
    );
  }
  if (options.padBytes < 0) {
    throw new FixtureLimitError('Padding bytes cannot be negative.', 'Set padding to 0 or more.');
  }
  const perEntryText = 96; // generous estimate of the canary line
  const expanded = options.entries * (perEntryText + options.padBytes);
  if (expanded > caps.maxExpandedBytes) {
    throw new FixtureLimitError(
      `This archive would expand to about ${expanded} bytes; the cap is ${caps.maxExpandedBytes}.`,
      'Fewer entries or less padding.',
    );
  }
  if (options.padBytes > 0 && options.entries * options.padBytes > caps.maxExpandedBytes) {
    throw new FixtureLimitError('Padding alone exceeds the expanded-size cap.', 'Reduce padding.');
  }
}

/**
 * Builds the archive: innermost zip first (entries with optional padding),
 * then wrapped `depth - 1` more times. The ratio of the innermost archive —
 * where all the compressible bytes live — must stay within the cap.
 */
export function buildFixtureZip(options: FixtureZipOptions): Uint8Array {
  assertArchiveLimits(options);
  const caps = FIXTURE_LIMITS.archive;

  const files: Record<string, Uint8Array> = {};
  let rawTotal = 0;
  for (let i = 0; i < options.entries; i += 1) {
    const name = entryName(options.names, i);
    if (nameSegmentBytes(name) > FIXTURE_LIMITS.maxNameSegmentBytes) {
      throw new FixtureLimitError(
        `Entry name "${name}" is longer than ${FIXTURE_LIMITS.maxNameSegmentBytes} bytes.`,
        'Shorten the name pattern for archive fixtures.',
      );
    }
    const header = strToU8(`ZeroUpload fixture entry ${i + 1}: ${options.canary ?? 'canary'}\n`);
    // Zeros on purpose: highly compressible padding is exactly what makes a
    // high compression ratio, and the ratio cap after the build is what keeps
    // that lever inside bomb-safe bounds.
    const pad = options.padBytes > 0 ? new Uint8Array(options.padBytes) : new Uint8Array(0);
    const body = new Uint8Array(header.length + pad.length);
    body.set(header, 0);
    body.set(pad, header.length);
    rawTotal += body.length;
    files[name] = body;
  }

  let archive = packZip(files);
  const ratio = rawTotal / Math.max(archive.length, 1);
  if (ratio > caps.maxRatio) {
    throw new FixtureLimitError(
      `Compression ratio ${ratio.toFixed(1)}:1 exceeds the ${caps.maxRatio}:1 cap.`,
      'Reduce the per-entry padding — highly compressible padding is how zip bombs are built.',
    );
  }

  // Nest: each outer level holds the previous archive as a single entry.
  for (let level = 2; level <= options.depth; level += 1) {
    archive = packZip({ [`nested/level-${level}.zip`]: archive });
  }
  if (archive.length > FIXTURE_LIMITS.maxBytesPerFile) {
    throw new FixtureLimitError(
      `The nested archive is ${archive.length} bytes; the per-file cap is ${FIXTURE_LIMITS.maxBytesPerFile}.`,
      'Lower the depth or entry count.',
    );
  }
  return archive;
}
