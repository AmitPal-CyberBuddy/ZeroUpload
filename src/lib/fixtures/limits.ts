/**
 * Hard caps for fixture generation.
 *
 * These are safety properties, not settings: every one of them is enforced in
 * code before allocation where possible, and asserted by tests. A generator
 * without caps is a decompression bomb with extra steps — the whole point of
 * this file is that "bounded" is a number, not an adjective.
 */

export const FIXTURE_LIMITS = {
  /** Files one run may produce. The matrix is refused, not silently truncated. */
  maxFilesPerRun: 60,
  /** Bytes one fixture may reach (covers `limit + 1` for a 32 MB target). */
  maxBytesPerFile: 32 * 1024 * 1024,
  /** Bytes one run may hold in memory in total. */
  maxTotalBytes: 96 * 1024 * 1024,
  /** UTF-8 bytes of one path segment inside a generated archive. */
  maxNameSegmentBytes: 240,
  archive: {
    /** Entries in one generated fixture archive. */
    maxEntries: 512,
    /** Expanded (uncompressed) size of one generated fixture archive. */
    maxExpandedBytes: 64 * 1024 * 1024,
    /** Nesting depth: a zip inside a zip inside … */
    maxDepth: 6,
    /** expanded ÷ compressed. The zip-bomb line. */
    maxRatio: 100,
  },
} as const;

export type FixtureLimits = typeof FIXTURE_LIMITS;

/** A run or cell refused because a cap would have been exceeded. */
export class FixtureLimitError extends Error {
  readonly hint: string;

  constructor(message: string, hint: string) {
    super(message);
    this.name = 'FixtureLimitError';
    this.hint = hint;
  }
}

/**
 * Refuses a plan whose *cell count* is over the run cap. Checked before a
 * single byte is built, so an over-large matrix costs one count, not a
 * allocation.
 */
export function assertCellCount(count: number): void {
  if (count > FIXTURE_LIMITS.maxFilesPerRun) {
    throw new FixtureLimitError(
      `This plan would generate ${count} files; the run cap is ${FIXTURE_LIMITS.maxFilesPerRun}.`,
      'Deselect a template, extension, pattern, MIME or size value — or generate the matrix in batches.',
    );
  }
}

/** Per-file ceiling, checked before padding or truncating to a target size. */
export function assertFileSize(size: number, fileName: string): void {
  if (size > FIXTURE_LIMITS.maxBytesPerFile) {
    throw new FixtureLimitError(
      `${fileName} would be ${size} bytes; the per-file cap is ${FIXTURE_LIMITS.maxBytesPerFile}.`,
      'Lower the target size or pick a smaller limit.',
    );
  }
}

/** Running total for a run, checked as bytes are produced. */
export function assertRunBytes(total: number): void {
  if (total > FIXTURE_LIMITS.maxTotalBytes) {
    throw new FixtureLimitError(
      `This run would produce ${total} bytes; the cap is ${FIXTURE_LIMITS.maxTotalBytes}.`,
      'Generate fewer or smaller fixtures in this run.',
    );
  }
}

/** UTF-8 byte length of one archive path segment. */
export function nameSegmentBytes(name: string): number {
  return new TextEncoder().encode(name).length;
}
