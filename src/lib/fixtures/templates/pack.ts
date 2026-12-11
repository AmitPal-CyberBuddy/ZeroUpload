/**
 * Deterministic ZIP packing for generated fixtures.
 *
 * A fixed modification time means the same plan produces byte-identical
 * archives, so SHA-256 values in a manifest are stable across runs and can be
 * compared as evidence. (fflate's default would embed the build clock.)
 *
 * Entry names are passed through verbatim — traversal-style names are the
 * whole point of some fixtures — which is why this exists separately from the
 * app's archive builder, whose job is to *sanitise* names in user files.
 */

import { zipSync, strToU8 } from 'fflate';

export { strToU8 };

/** 2020-01-01T00:00:00Z, inside the DOS timestamp range and far from "now". */
export const FIXTURE_ZIP_DATE = new Date(Date.UTC(2020, 0, 1));

export function packZip(files: Record<string, Uint8Array>, level: 6 | 0 = 6): Uint8Array {
  return zipSync(files, { level, mtime: FIXTURE_ZIP_DATE });
}
