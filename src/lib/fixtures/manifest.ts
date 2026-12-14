/**
 * Evidence export: JSON and CSV manifests.
 *
 * A manifest is the record of what was generated and why — the same rows the
 * results table shows, in a form that diffs, attaches to a report and can be
 * re-hashed later. Bytes are never included; the fixtures themselves are the
 * attachments.
 */

import type {
  FixtureManifest,
  FixturePlan,
  FixtureRunResult,
  GeneratedFixture,
  ManifestFixture,
} from './types';

function toManifestFixture(fixture: GeneratedFixture, bundleName: string): ManifestFixture {
  const row: ManifestFixture = {
    id: fixture.id,
    fileName: fixture.fileName,
    template: fixture.templateId,
    templateLabel: fixture.templateLabel,
    extension: fixture.extension,
    pattern: fixture.patternId,
    declaredMime: fixture.declaredMime,
    naturalMime: fixture.naturalMime,
    marker: fixture.marker,
    sizeMode: fixture.sizeMode,
    sizeLabel: fixture.sizeLabel,
    size: fixture.size,
    sha256: fixture.sha256,
    objective: fixture.objective,
    validity: fixture.validity,
    warnings: fixture.warnings,
    nameRisk: fixture.nameRisk,
  };
  if (fixture.optIn) row.optIn = fixture.optIn;
  if (bundleName !== fixture.fileName) row.bundleName = bundleName;
  return row;
}

/**
 * Bundle names: identical file names (same bytes, different declared MIME)
 * would silently overwrite each other inside a ZIP record, so the *bundle*
 * disambiguates with a numeric suffix while the intended name stays truthful
 * in every other surface.
 */
export function bundleNamesFor(fixtures: readonly GeneratedFixture[]): string[] {
  const seen = new Map<string, number>();
  return fixtures.map((fixture) => {
    const count = seen.get(fixture.fileName) ?? 0;
    seen.set(fixture.fileName, count + 1);
    if (count === 0) return fixture.fileName;
    const dot = fixture.fileName.lastIndexOf('.');
    const suffix = ` (${count + 1})`;
    return dot > 0
      ? `${fixture.fileName.slice(0, dot)}${suffix}${fixture.fileName.slice(dot)}`
      : `${fixture.fileName}${suffix}`;
  });
}

export function buildManifest(
  run: FixtureRunResult,
  plan: FixturePlan,
  generatedAt: string = new Date().toISOString(),
): FixtureManifest {
  const bundleNames = bundleNamesFor(run.fixtures);
  return {
    schema: 'zeroupload.fixture-manifest/v1',
    generatedAt,
    acknowledgement: 'authorized-testing/v1',
    limits: { ...run.limits },
    plan: {
      templates: plan.templates,
      extensions: plan.extensions,
      patterns: plan.patterns,
      mimes: plan.mimes,
      sizes: plan.sizes,
      sizeMode: plan.sizeMode,
      marker: plan.marker,
      limitBytes: plan.limitBytes,
      eicarOptIn: plan.eicarOptIn,
      archive: plan.archive,
    },
    fixtures: run.fixtures.map((fixture, index) =>
      toManifestFixture(fixture, bundleNames[index] ?? fixture.fileName),
    ),
    skipped: run.skipped,
  };
}

export function manifestToJson(manifest: FixtureManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/* ---------------------------------- CSV ---------------------------------- */

function csvCell(value: string | number | boolean | undefined): string {
  if (value === undefined) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const CSV_COLUMNS = [
  'id',
  'fileName',
  'bundleName',
  'template',
  'extension',
  'pattern',
  'declaredMime',
  'naturalMime',
  'marker',
  'sizeMode',
  'sizeLabel',
  'size',
  'sha256',
  'validity',
  'nameRisk',
  'objective',
  'warnings',
  'optIn',
] as const;

export function manifestToCsv(manifest: FixtureManifest): string {
  const rows: string[] = [CSV_COLUMNS.join(',')];
  for (const fixture of manifest.fixtures) {
    rows.push(
      CSV_COLUMNS.map((column) => {
        if (column === 'warnings') return csvCell(fixture.warnings.join(' | '));
        return csvCell((fixture as unknown as Record<string, string | number | boolean | undefined>)[column]);
      }).join(','),
    );
  }
  return `${rows.join('\r\n')}\r\n`;
}
