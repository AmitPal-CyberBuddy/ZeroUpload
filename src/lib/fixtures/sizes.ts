/**
 * Exact-size generation with honest validity.
 *
 * A boundary fixture is one of three things, and the result must say which:
 *
 *  - **valid**           — the format's own structure was updated to the new
 *                          size (BMP's file-size field; newline-padded text),
 *  - **valid-padded**    — real bytes with trailing padding after the
 *                          format's terminator (tolerated by most parsers,
 *                          rejected by strict ones), or
 *  - **malformed**       — cut mid-structure on purpose.
 *
 * Nothing here ever claims a padded file is pristine.
 */

import type { SizeMode, SizeSpec, TemplateId, Validity } from './types';
import { FIXTURE_LIMITS } from './limits';
import { bmpPatchFileSize } from './templates/images';

export interface SizedBytes {
  bytes: Uint8Array;
  validity: Validity;
  warnings: string[];
}

export interface SizeSkip {
  skip: string;
}

/** Text-family templates: truncation and newline padding keep them coherent. */
const TEXT_TEMPLATES: ReadonlySet<TemplateId> = new Set([
  'txt',
  'csv',
  'html',
  'xml',
  'json',
  'svg',
  'php',
  'asp',
  'jsp',
  'cgi',
]);

/** Short human label for a size spec, shown in results and manifests. */
export function sizeLabel(spec: SizeSpec): string {
  switch (spec.kind) {
    case 'natural':
      return 'natural size';
    case 'empty':
      return 'empty (0 B)';
    case 'limit':
      if (spec.offset === -1) return 'limit − 1';
      if (spec.offset === 0) return 'limit';
      return 'limit + 1';
    case 'multiple':
      return `${spec.factor}× limit`;
    case 'exact':
      return `${spec.bytes} B exact`;
  }
}

/** Resolved target for a spec, or `null` when the spec carries no target. */
export function targetBytesFor(spec: SizeSpec, limitBytes: number): number | null {
  switch (spec.kind) {
    case 'natural':
      return null;
    case 'empty':
      return 0;
    case 'limit':
      return Math.max(0, limitBytes + spec.offset);
    case 'multiple':
      return limitBytes * spec.factor;
    case 'exact':
      return Math.max(0, spec.bytes);
  }
}

function padBytesFor(template: TemplateId): { fill: number; kind: 'text' | 'percent' | 'zeros' } {
  if (TEXT_TEMPLATES.has(template)) return { fill: 0x0a, kind: 'text' };
  if (template === 'pdf') return { fill: 0x25, kind: 'percent' }; // '%'
  return { fill: 0x00, kind: 'zeros' };
}

/** The plan's target upload limit, used by `limit` and `multiple` specs. */
export interface ApplySizeOptions {
  limitBytes: number;
}

/** Public entry: resolves the plan limit, then applies the spec. */
export function applySizeWithLimit(
  natural: Uint8Array,
  spec: SizeSpec,
  mode: SizeMode,
  template: TemplateId,
  options: ApplySizeOptions,
): SizedBytes | SizeSkip {
  if (spec.kind === 'natural') {
    return { bytes: natural, validity: 'valid', warnings: [] };
  }
  if (spec.kind === 'empty') {
    return { bytes: new Uint8Array(0), validity: 'empty', warnings: ['Zero-byte file.'] };
  }

  const resolved = targetBytesFor(spec, options.limitBytes)!;
  if (resolved > FIXTURE_LIMITS.maxBytesPerFile) {
    return {
      skip: `Target ${resolved} B exceeds the ${FIXTURE_LIMITS.maxBytesPerFile} B per-file cap.`,
    };
  }
  if (mode === 'natural') {
    return { skip: 'Boundary sizes need Pad or Truncate mode, not natural size.' };
  }

  if (mode === 'pad') {
    if (resolved < natural.length) {
      return { skip: `Padding cannot shrink ${natural.length} B to ${resolved} B.` };
    }
    if (resolved === natural.length) {
      return { bytes: natural, validity: 'valid', warnings: [] };
    }
    return padTo(natural, resolved, template);
  }

  if (resolved > natural.length) {
    return { skip: `Truncating cannot grow ${natural.length} B to ${resolved} B.` };
  }
  const cut = natural.slice(0, resolved);
  if (resolved === 0) {
    return { bytes: cut, validity: 'empty', warnings: ['Zero-byte file.'] };
  }
  if (TEXT_TEMPLATES.has(template)) {
    return {
      bytes: cut,
      validity: 'valid',
      warnings: [`Truncated to ${resolved} of ${natural.length} B — still valid text, may end mid-line.`],
    };
  }
  return {
    bytes: cut,
    validity: 'malformed',
    warnings: [`Cut at ${resolved} of ${natural.length} B — structure intentionally broken.`],
  };
}

function padTo(natural: Uint8Array, target: number, template: TemplateId): SizedBytes {
  const { fill, kind } = padBytesFor(template);
  const out = new Uint8Array(target);
  out.fill(fill);
  out.set(natural, 0);

  if (kind === 'text') {
    return {
      bytes: out,
      validity: 'valid',
      warnings: [`Padded with newlines from ${natural.length} B to ${target} B — structure intact.`],
    };
  }
  if (template === 'bmp') {
    // Keep the file internally consistent: bfSize must match the new length.
    bmpPatchFileSize(out, target);
    return {
      bytes: out,
      validity: 'valid',
      warnings: [`Padded to ${target} B with the BMP file-size field updated to match.`],
    };
  }
  const note =
    kind === 'percent'
      ? `Padded to ${target} B with % comment lines after %%EOF — most viewers tolerate trailing data.`
      : `Padded to ${target} B with trailing bytes after the format terminator — most parsers tolerate them, strict ones reject.`;
  return { bytes: out, validity: 'valid-padded', warnings: [note] };
}
