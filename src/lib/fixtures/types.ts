/**
 * The data model for the Authorized Upload Test Fixture Generator.
 *
 * A *plan* is the matrix the user configured (templates × extension labels ×
 * filename patterns × declared MIME × sizes × marker). `generateFixtures`
 * expands it into cells, builds bytes for each one, and returns
 * `GeneratedFixture`s carrying everything a manifest row needs — including the
 * bytes, which never leave memory except as a local download.
 *
 * Three properties are deliberately separate, because conflating them is the
 * classic mistake in upload testing:
 *
 *  1. the **extension label** (what the file is called),
 *  2. the **template** (what the bytes actually are), and
 *  3. the **marker** (which inert diagnostic text, if any, is embedded).
 *
 * A `.php` label on PNG bytes is a different test from PNG bytes with a `.php`
 * label *and* a script marker — the matrix can express both.
 */

import type { FixtureLimits } from './limits';

/** What the bytes really are. Every id maps to a safe, bounded generator. */
export type TemplateId =
  | 'png'
  | 'jpeg'
  | 'gif'
  | 'bmp'
  | 'tiff'
  | 'svg'
  | 'pdf'
  | 'txt'
  | 'csv'
  | 'html'
  | 'xml'
  | 'json'
  | 'docx'
  | 'xlsx'
  | 'zip'
  | 'php'
  | 'asp'
  | 'jsp'
  | 'cgi'
  | 'eicar';

/**
 * Inert content markers.
 *
 *  - `none`    — the template's plainest valid form.
 *  - `canary`  — the `ZEROUPLOAD-CANARY-…` string embedded where the format
 *                has a channel for it (a PNG tEXt chunk, a JPEG COM marker,
 *                body text, an archive entry…). Formats with no channel get a
 *                warning instead of a silent lie.
 *  - `active`  — the format's inert active-content diagnostic: a script tag in
 *                HTML/SVG, an OpenAction JS `app.alert` in PDF, an external
 *                entity pointing at a permanently non-resolving `.invalid`
 *                host in XML, formula prefixes in CSV/XLSX. Never a gadget:
 *                no file disclosure, no command execution, no network egress
 *                from the file itself.
 */
export type MarkerMode = 'none' | 'canary' | 'active';

/** How a target size is reached. */
export type SizeMode = 'natural' | 'pad' | 'truncate';

/** What the resulting bytes honestly are. The UI must never upgrade this. */
export type Validity = 'valid' | 'valid-padded' | 'malformed' | 'empty';

/** Filename patterns. Each produces one or more base names for a given extension. */
export type FilenamePatternId =
  | 'plain'
  | 'case'
  | 'unicode'
  | 'bidi'
  | 'control'
  | 'long'
  | 'reserved'
  | 'traversal'
  | 'trailing-dot'
  | 'trailing-space'
  | 'ads';

/**
 * One value on the size axis.
 *
 * `limit` is relative to the plan's configured target limit, so the same preset
 * works whether the application under test caps uploads at 1 MB or 100 MB.
 */
export type SizeSpec =
  | { kind: 'natural' }
  | { kind: 'empty' }
  | { kind: 'limit'; offset: -1 | 0 | 1 }
  | { kind: 'multiple'; factor: 2 }
  | { kind: 'exact'; bytes: number };

export interface ArchiveOptions {
  /** Entry names: plain sequential, or traversal-style hostile names. */
  names: 'plain' | 'traversal';
  /** Number of entries in the innermost archive (capped). */
  entries: number;
  /** Nesting depth: 1 = flat archive (capped). */
  depth: number;
  /** Zero padding per entry, used to approach — never exceed — the ratio cap. */
  padBytes: number;
}

export interface FixturePlan {
  templates: TemplateId[];
  /** Extension labels, each with a leading dot: `.png`, `.PNG`, `.php.png`. */
  extensions: string[];
  patterns: FilenamePatternId[];
  /** Sentinel `natural` (see mimes.ts) or literal MIME strings. */
  mimes: string[];
  sizes: SizeSpec[];
  sizeMode: SizeMode;
  marker: MarkerMode;
  /** Target upload limit the `limit` size specs are relative to. */
  limitBytes: number;
  /** EICAR never generates without this. */
  eicarOptIn: boolean;
  /** Applied to every `zip` cell. */
  archive: ArchiveOptions;
}

/** A cell of the matrix that could not be built, and why. Never silent. */
export interface SkippedCell {
  fileName: string;
  reason: string;
}

export interface GeneratedFixture {
  /** Stable within a run; the manifest's join key. */
  id: string;
  /** The exact intended filename. Browsers may rename on individual download. */
  fileName: string;
  templateId: TemplateId;
  templateLabel: string;
  /** Extension label actually used, e.g. `.php.png`. */
  extension: string;
  baseName: string;
  patternId: FilenamePatternId;
  /** What a tester should send as `Content-Type` for this part. */
  declaredMime: string;
  /** The MIME the bytes actually are. */
  naturalMime: string;
  marker: MarkerMode;
  sizeMode: SizeMode;
  /** Human label for the size spec, e.g. `limit + 1`. */
  sizeLabel: string;
  bytes: Uint8Array;
  size: number;
  sha256: string;
  /** One line: what uploading this file tests. */
  objective: string;
  validity: Validity;
  warnings: string[];
  /** True when the browser is likely to alter the name on individual download. */
  nameRisk: boolean;
  /** Set when the run used the EICAR opt-in. */
  optIn?: 'eicar';
}

export interface FixtureRunResult {
  fixtures: GeneratedFixture[];
  skipped: SkippedCell[];
  totalBytes: number;
  /** The caps the run was checked against — surfaced in the UI. */
  limits: FixtureLimits;
}

/** Everything in a manifest row except the bytes. */
export interface ManifestFixture {
  id: string;
  fileName: string;
  template: TemplateId;
  templateLabel: string;
  extension: string;
  pattern: FilenamePatternId;
  declaredMime: string;
  naturalMime: string;
  marker: MarkerMode;
  sizeMode: SizeMode;
  sizeLabel: string;
  size: number;
  sha256: string;
  objective: string;
  validity: Validity;
  warnings: string[];
  nameRisk: boolean;
  /** Set only when the ZIP bundle had to rename this row to stay unique. */
  bundleName?: string;
  optIn?: 'eicar';
}

export interface FixtureManifest {
  schema: 'zeroupload.fixture-manifest/v1';
  generatedAt: string;
  acknowledgement: 'authorized-testing/v1';
  limits: Record<string, unknown>;
  plan: Record<string, unknown>;
  fixtures: ManifestFixture[];
  skipped: SkippedCell[];
}
