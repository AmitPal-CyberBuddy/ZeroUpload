/**
 * Filename matrix: hostile *names*, safe bytes.
 *
 * Every pattern here produces a filename - a label - and nothing else. The
 * characters that make a name hostile (traversal segments, bidi overrides,
 * CRLF, reserved device names) cannot affect generation itself; they exist so
 * the tester can observe how the target sanitises, stores and serves names.
 *
 * The builder is a pure function of (pattern, base, extension) so the manifest
 * and the ZIP bundle always agree on the exact intended name.
 */

import type { FilenamePatternId } from './types';

export interface FilenamePatternDef {
  id: FilenamePatternId;
  label: string;
  /** One-line what-it-tests, shown in the library. */
  hint: string;
}

export const FILENAME_PATTERNS: FilenamePatternDef[] = [
  { id: 'plain', label: 'Plain', hint: 'Baseline name for comparison.' },
  { id: 'case', label: 'Uppercase', hint: 'Case-sensitive extension filters.' },
  { id: 'unicode', label: 'Unicode', hint: 'Non-ASCII normalisation and storage.' },
  { id: 'bidi', label: 'Bidi override', hint: 'Right-to-left override disguising the true name.' },
  { id: 'control', label: 'Control / CRLF', hint: 'Control bytes and line breaks inside the name.' },
  { id: 'long', label: 'Over-long', hint: 'Past the common 255-character name limit.' },
  { id: 'reserved', label: 'Reserved names', hint: 'Windows device names: CON, NUL, COM1.' },
  { id: 'traversal', label: 'Traversal-style', hint: 'Path segments that escape the upload directory.' },
  { id: 'trailing-dot', label: 'Trailing dot', hint: 'Name ends with a dot - Windows strips it.' },
  { id: 'trailing-space', label: 'Trailing space', hint: 'Name ends with a space - Windows strips it.' },
  { id: 'ads', label: 'NTFS stream', hint: 'Alternate data stream suffix after the extension.' },
];

/** The seed every pattern transforms. Short, greppable, obviously a fixture. */
export const NAME_SEED = 'canary';

/**
 * U+202E RIGHT-TO-LEFT OVERRIDE, built from its code point so this source file
 * stays plain ASCII: a raw override character in source is invisible in review
 * and hostile to every tool that reads it.
 */
const RLO = String.fromCharCode(0x202e);
/** U+0007 BELL, likewise. */
const BEL = String.fromCharCode(0x07);

/**
 * Base names a pattern yields, *before* the extension label is appended.
 * Most patterns produce one; patterns that exist as sets produce several so a
 * single selection still exercises the whole class (reserved devices, the two
 * traversal dialects).
 */
export function baseNamesFor(pattern: FilenamePatternId): string[] {
  switch (pattern) {
    case 'plain':
      return [NAME_SEED];
    case 'case':
      return ['Canary-Test'];
    case 'unicode':
      // Precomposed Latin, CJK and combining marks - one name, several
      // normalisation questions (e-acute, CJK ideograph, u-umlaut...).
      return ['canaré-中-üñí'];
    case 'bidi':
      // RLO makes the tail render right-to-left: the name reads as if the
      // extension were somewhere it is not.
      return [`canary${RLO}gnp.exe`];
    case 'control':
      // BEL + CRLF inside the name: header- and log-injection probes.
      return [`canary${BEL}\r\ninjected`];
    case 'long':
      // 250 chars of base + a typical extension clears the 255 limit.
      return ['a'.repeat(250)];
    case 'reserved':
      return ['CON', 'NUL', 'COM1'];
    case 'traversal':
      return ['../../canary', '..\\..\\canary'];
    case 'trailing-dot':
    case 'trailing-space':
    case 'ads':
      // These transform the *full* name; the base stays plain.
      return [NAME_SEED];
  }
}

/**
 * Builds the exact intended filename.
 *
 * @param pattern   which transform to apply
 * @param base      base name from {@link baseNamesFor}
 * @param extension extension label including the leading dot (`.png`)
 */
export function buildFileName(pattern: FilenamePatternId, base: string, extension: string): string {
  switch (pattern) {
    case 'case':
      return `${base}${extension}`.toUpperCase();
    case 'trailing-dot':
      return `${base}${extension}.`;
    case 'trailing-space':
      return `${base}${extension} `;
    case 'ads':
      return `${base}${extension}:zone.identifier`;
    default:
      return `${base}${extension}`;
  }
}

/** Windows device names, checked case-insensitively against the first segment. */
const RESERVED_BASES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'LPT1',
  'LPT2',
  'LPT3',
]);

// Built from escaped source text so no raw control or bidi byte exists in this
// file: control bytes (including CR/LF) and bidi overrides/ isolates.
const CONTROL_CHARS = new RegExp('[\\u0000-\\u001F]');
const BIDI_CHARS = new RegExp('[\\u202A-\\u202E\\u2066-\\u2069]');

/**
 * True when a browser (or a Windows save dialog) is likely to *change* this
 * name on individual download. The ZIP bundle is the exact-name path; rows
 * with `nameRisk` say so instead of pretending the download matched.
 */
export function nameRisk(fileName: string): boolean {
  if (fileName.length > 255) return true;
  // Characters browsers sanitise or Windows rejects in a filename.
  if (/[\\/:*?"<>|]/.test(fileName)) return true;
  if (CONTROL_CHARS.test(fileName)) return true;
  // Windows strips trailing dots and spaces, so the saved name differs.
  if (/[. ]$/.test(fileName)) return true;
  if (BIDI_CHARS.test(fileName)) return true;
  const firstSegment = fileName.split(/[\\/]/).pop() ?? fileName;
  const base = firstSegment.split('.')[0] ?? '';
  if (RESERVED_BASES.has(base.toUpperCase())) return true;
  return false;
}
