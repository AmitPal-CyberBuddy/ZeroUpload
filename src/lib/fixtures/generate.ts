/**
 * Plan expansion and fixture generation.
 *
 * The matrix is expanded cell by cell; every cell passes through the same
 * pipeline: build natural bytes (cached per template+marker+archive) → apply
 * the size spec → safety lint → hash → describe. Two refusals are *visible*
 * rather than silent — cells that cannot be built are reported as skipped
 * with a reason, and runs past a cap throw before any download exists.
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { assertCellCount, assertRunBytes, FIXTURE_LIMITS, FixtureLimitError } from './limits';
import { assertSafeContent } from './safety';
import { baseNamesFor, buildFileName, nameRisk } from './filenames';
import { resolveMime, TEMPLATE_EXTENSION, TEMPLATE_LABEL, TEMPLATE_MIME } from './mimes';
import { buildTemplate, markerAppliedFor, supportsActiveMarker, supportsCanary } from './templates';
import { applySizeWithLimit, sizeLabel } from './sizes';
import type {
  FilenamePatternId,
  FixturePlan,
  FixtureRunResult,
  GeneratedFixture,
  SizeSpec,
  SkippedCell,
  TemplateId,
} from './types';

export interface FixtureCell {
  template: TemplateId;
  pattern: FilenamePatternId;
  base: string;
  extension: string;
  mimeChoice: string;
  spec: SizeSpec;
  fileName: string;
}

/** Extensions that legitimately belong to a template (aliases included). */
const EXTENSION_FAMILY: Record<TemplateId, string[]> = {
  png: ['.png'],
  jpeg: ['.jpg', '.jpeg'],
  gif: ['.gif'],
  bmp: ['.bmp'],
  tiff: ['.tiff', '.tif'],
  svg: ['.svg'],
  pdf: ['.pdf'],
  txt: ['.txt'],
  csv: ['.csv'],
  html: ['.html', '.htm'],
  xml: ['.xml'],
  json: ['.json'],
  docx: ['.docx'],
  xlsx: ['.xlsx'],
  zip: ['.zip'],
  php: ['.php', '.phtml'],
  asp: ['.asp', '.asa'],
  jsp: ['.jsp', '.jspx'],
  cgi: ['.cgi', '.pl'],
  eicar: ['.com', '.exe', '.scr'],
};

/**
 * The extension-axis sentinel that means "the canonical extension for this
 * template". It exists so a baseline preset can say *matched pairs* — PNG with
 * `.png`, PDF with `.pdf` — without the cross product producing mismatches
 * nobody asked for. Explicit extension labels still cross-product on purpose.
 */
export const EXTENSION_AUTO = 'auto';

/** Every cell of the plan, in a stable order. */
export function expandPlan(plan: FixturePlan): FixtureCell[] {
  const cells: FixtureCell[] = [];
  for (const template of plan.templates) {
    for (const pattern of plan.patterns) {
      for (const base of baseNamesFor(pattern)) {
        for (const rawExtension of plan.extensions) {
          const extension = rawExtension === EXTENSION_AUTO ? TEMPLATE_EXTENSION[template] : rawExtension;
          for (const mimeChoice of plan.mimes) {
            for (const spec of plan.sizes) {
              cells.push({
                template,
                pattern,
                base,
                extension,
                mimeChoice,
                spec,
                fileName: buildFileName(pattern, base, extension),
              });
            }
          }
        }
      }
    }
  }
  return cells;
}

/** Cell count only — the cheap number the UI shows while configuring. */
export function planCellCount(plan: FixturePlan): number {
  return expandPlan(plan).length;
}

/* --------------------------- natural-size cache -------------------------- */

const naturalCache = new Map<string, Uint8Array>();
const NATURAL_CACHE_CAP = 48;

function naturalKey(template: TemplateId, plan: FixturePlan): string {
  return JSON.stringify([template, plan.marker, template === 'zip' ? plan.archive : null]);
}

function naturalFor(cell: FixtureCell, plan: FixturePlan): { bytes: Uint8Array; markerApplied: boolean } {
  const key = naturalKey(cell.template, plan);
  const cached = naturalCache.get(key);
  if (cached) {
    return { bytes: cached, markerApplied: markerAppliedFor(cell.template, plan.marker) };
  }
  const built = buildTemplate(cell.template, { marker: plan.marker, archive: plan.archive });
  if (naturalCache.size >= NATURAL_CACHE_CAP) naturalCache.clear();
  naturalCache.set(key, built.bytes);
  return { bytes: built.bytes, markerApplied: built.markerApplied };
}


/** Test hook: drop cached naturals (generation is otherwise pure + cached). */
export function clearNaturalCache(): void {
  naturalCache.clear();
}

/* -------------------------------- estimate ------------------------------ */

export interface PlanEstimate {
  /** Cells before skip logic — what `assertCellCount` refuses on. */
  cellCount: number;
  /** Cells that will actually produce a file (mirrors generate's skips). */
  files: number;
  /** Cells generate will record as skipped, with a reason each. */
  skippedCells: number;
  /** Sum of the files' byte sizes. */
  estimatedBytes: number;
  overFileCount: boolean;
  overTotalBytes: boolean;
}

/**
 * Count and byte estimate *before* generating. Boundary cells count at their
 * target size (pad) or min(target, natural) (truncate), naturals at their
 * real size — generated once and cached, so the preview costs one build per
 * template rather than one per cell.
 */
export function estimatePlan(plan: FixturePlan): PlanEstimate {
  const cells = expandPlan(plan);
  let bytes = 0;
  let files = 0;
  let skippedCells = 0;
  // Mirror generate's skip rules exactly, so the preview cannot promise a
  // count or byte total the run then refuses (or vice versa) — and without
  // allocating a single pad, since this runs on every chip toggle.
  for (const cell of cells) {
    if (isCellInvalidExtension(cell) || (cell.template === 'eicar' && !plan.eicarOptIn)) {
      skippedCells += 1;
      continue;
    }
    if (cell.spec.kind === 'natural') {
      files += 1;
      bytes += naturalFor(cell, plan).bytes.length;
      continue;
    }
    if (cell.spec.kind === 'empty') {
      files += 1;
      continue;
    }
    const target = resolvedTarget(cell.spec, plan.limitBytes)!;
    if (target > FIXTURE_LIMITS.maxBytesPerFile || plan.sizeMode === 'natural') {
      skippedCells += 1;
      continue;
    }
    const naturalLength = naturalFor(cell, plan).bytes.length;
    if (plan.sizeMode === 'pad' ? target < naturalLength : target > naturalLength) {
      skippedCells += 1;
      continue;
    }
    files += 1;
    bytes += target;
  }
  return {
    cellCount: cells.length,
    files,
    skippedCells,
    estimatedBytes: bytes,
    overFileCount: cells.length > FIXTURE_LIMITS.maxFilesPerRun,
    overTotalBytes: bytes > FIXTURE_LIMITS.maxTotalBytes,
  };
}

function resolvedTarget(spec: SizeSpec, limitBytes: number): number | null {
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

/* ------------------------------- objectives ----------------------------- */

const PATTERN_OBJECTIVE: Record<FilenamePatternId, string> = {
  plain: '',
  case: 'Uppercase name — case-sensitive filter probe.',
  unicode: 'Unicode name — normalisation and storage round-trip.',
  bidi: 'Bidi override in the name — does the UI show the real name?',
  control: 'Control bytes and CRLF in the name — header and log-injection probe.',
  long: 'Over-long name — the common 255-character limit.',
  reserved: 'Windows device name — reserved-name handling.',
  traversal: 'Path-traversal name — is the name sanitised before storage?',
  'trailing-dot': 'Trailing dot — Windows strips it; does the server?',
  'trailing-space': 'Trailing space — Windows strips it; does the server?',
  ads: 'NTFS alternate-data-stream suffix — how are streams stored?',
};

function sizeObjective(spec: SizeSpec): string {
  switch (spec.kind) {
    case 'natural':
      return '';
    case 'empty':
      return 'Zero-byte upload — does the endpoint accept nothing at all?';
    case 'limit':
      if (spec.offset === -1) return 'One byte under the limit — must be accepted.';
      if (spec.offset === 0) return 'Exactly at the limit — the boundary itself.';
      return 'One byte over the limit — must be rejected.';
    case 'multiple':
      return `${spec.factor}× the limit — must be rejected.`;
    case 'exact':
      return `Exactly ${spec.bytes} bytes.`;
  }
}

function extensionObjective(cell: FixtureCell): string {
  const family = EXTENSION_FAMILY[cell.template];
  const lower = cell.extension.toLowerCase();
  const lastDot = cell.extension.lastIndexOf('.');
  const last = lastDot >= 0 ? cell.extension.slice(lastDot) : cell.extension;
  if (!family.includes(last)) {
    return `${cell.extension} label on ${TEMPLATE_LABEL[cell.template]} bytes — name or content, which does the check read?`;
  }
  if (cell.extension !== lower) {
    return 'Uppercase extension — case-sensitive filter probe.';
  }
  const dots = (cell.extension.match(/\./g) ?? []).length;
  if (dots >= 2) {
    return 'Double extension — which segment does the filter read?';
  }
  return '';
}

function mimeObjective(declared: string, natural: string): string {
  if (declared === natural) return '';
  return `Declared ${declared} — header or bytes, which wins?`;
}

function markerObjective(plan: FixturePlan, applied: boolean): string {
  if (plan.marker === 'none') return '';
  if (plan.marker === 'active') {
    return applied
      ? 'Inert active-content marker — does it run when the file is served back?'
      : 'Requested active marker — this format has no such channel.';
  }
  return applied
    ? 'Embedded canary — does it survive storage and serving?'
    : 'Requested canary — this format has no text channel.';
}

function objectiveFor(
  cell: FixtureCell,
  info: { declared: string; naturalMime: string; markerApplied: boolean; plan: FixturePlan },
): string {
  const clauses: string[] = [];
  const baseline = `Valid ${TEMPLATE_LABEL[cell.template]} as the control for its own mislabelled copies.`;
  const specific = [
    sizeObjective(cell.spec),
    extensionObjective(cell),
    PATTERN_OBJECTIVE[cell.pattern],
    mimeObjective(info.declared, info.naturalMime),
    markerObjective(info.plan, info.markerApplied),
  ].filter(Boolean);
  clauses.push(baseline);
  clauses.push(...specific.slice(0, 3));
  return clauses.join(' ');
}

/* ------------------------------- generation ----------------------------- */

function isCellInvalidExtension(cell: FixtureCell): string | null {
  if (!cell.extension.startsWith('.') || cell.extension.length < 2) {
    return `Extension "${cell.extension}" must start with a dot.`;
  }
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(cell.extension)) {
    return `Extension "${cell.extension}" contains characters no filename may carry.`;
  }
  return null;
}

export async function generateFixtures(plan: FixturePlan): Promise<FixtureRunResult> {
  const cells = expandPlan(plan);
  // Refused before a byte is built — a count, not an allocation.
  assertCellCount(cells.length);

  const fixtures: GeneratedFixture[] = [];
  const skipped: SkippedCell[] = [];
  let totalBytes = 0;
  let index = 0;

  for (const cell of cells) {
    const invalid = isCellInvalidExtension(cell);
    if (invalid) {
      skipped.push({ fileName: cell.fileName, reason: invalid });
      continue;
    }
    if (cell.template === 'eicar' && !plan.eicarOptIn) {
      skipped.push({
        fileName: cell.fileName,
        reason: 'EICAR is opt-in — enable the EICAR toggle to generate it.',
      });
      continue;
    }

    const natural = naturalFor(cell, plan);
    const sized = applySizeWithLimit(natural.bytes, cell.spec, plan.sizeMode, cell.template, {
      limitBytes: plan.limitBytes,
    });
    if ('skip' in sized) {
      skipped.push({ fileName: cell.fileName, reason: sized.skip });
      continue;
    }

    const bytes = sized.bytes;
    // The enforced boundary: nothing leaves this function that would not pass
    // the safety lint.
    assertSafeContent(bytes, cell.fileName);

    totalBytes += bytes.length;
    assertRunBytes(totalBytes);

    const declared = resolveMime(cell.mimeChoice, cell.template);
    const naturalMime = TEMPLATE_MIME[cell.template];
    const warnings = [...sized.warnings];

    if (nameRisk(cell.fileName)) {
      warnings.push('Browsers may rename this file on individual download — use the ZIP bundle for the exact name.');
    }
    if (declared !== naturalMime) {
      warnings.push(`Declared ${declared} but the content is ${naturalMime} — the mismatch is the test.`);
    }
    if (plan.marker === 'canary' && !natural.markerApplied) {
      warnings.push('This format has no text channel — the canary was not embedded.');
    }
    if (plan.marker === 'active' && !supportsActiveMarker(cell.template)) {
      warnings.push(
        supportsCanary(cell.template)
          ? 'No active-content channel for this format — the canary was embedded instead.'
          : 'This format has no marker channel.',
      );
    }
    if (cell.template === 'zip') {
      warnings.push('Archive fixture: entry names inside are hostile by design. This app never extracts them.');
    }
    if (cell.template === 'eicar') {
      warnings.push('EICAR test string — antivirus on this machine may quarantine the file.');
    }

    const fixture: GeneratedFixture = {
      id: `f-${String(index + 1).padStart(3, '0')}`,
      fileName: cell.fileName,
      templateId: cell.template,
      templateLabel: TEMPLATE_LABEL[cell.template],
      extension: cell.extension,
      baseName: cell.base,
      patternId: cell.pattern,
      declaredMime: declared,
      naturalMime,
      marker: plan.marker,
      sizeMode: cell.spec.kind === 'natural' ? 'natural' : plan.sizeMode,
      sizeLabel: sizeLabel(cell.spec),
      bytes,
      size: bytes.length,
      sha256: bytesToHex(sha256(bytes)),
      objective: objectiveFor(cell, {
        declared,
        naturalMime,
        markerApplied: natural.markerApplied,
        plan,
      }),
      validity: sized.validity,
      warnings,
      nameRisk: nameRisk(cell.fileName),
    };
    if (cell.template === 'eicar') fixture.optIn = 'eicar';

    fixtures.push(fixture);
    index += 1;
  }

  return { fixtures, skipped, totalBytes, limits: FIXTURE_LIMITS };
}

/** Re-exported so callers can build the same refusal without generating. */
export { FixtureLimitError };
