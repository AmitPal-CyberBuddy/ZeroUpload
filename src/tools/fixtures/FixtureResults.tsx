import { Link } from 'react-router-dom';
import type { FixturePlan, FixtureRunResult, GeneratedFixture, Validity } from '../../lib/fixtures';
import {
  buildManifest,
  bundleFixtures,
  bundleFileName,
  manifestToCsv,
  manifestToJson,
  nameRisk,
} from '../../lib/fixtures';
import { formatBytes, middleTruncate } from '../../lib/files/format';
import { triggerDownload } from '../../lib/files/download';
import { CopyButton } from '../../components/ui/controls';
import { Icon } from '../../components/ui/Icon';

interface FixtureResultsProps {
  run: FixtureRunResult | null;
  /** The plan that produced the run — the manifest records it verbatim. */
  plan: FixturePlan;
  onClear: () => void;
}

/**
 * All four validity states, spelled out. The honesty rule in the plan: a
 * padded boundary file never claims to be a pristine valid file, and an
 * empty file says so rather than hiding behind a generic badge.
 */
const VALIDITY_LABEL: Record<Validity, string> = {
  valid: 'Valid',
  'valid-padded': 'Valid (padded)',
  malformed: 'Malformed by design',
  empty: 'Empty (0 B)',
};

const VALIDITY_CLASS: Record<Validity, string> = {
  valid: 'fx-validity--ok',
  'valid-padded': 'fx-validity--padded',
  malformed: 'fx-validity--bad',
  empty: 'fx-validity--empty',
};

const VALIDITY_TITLE: Record<Validity, string> = {
  valid: 'Bytes match the declared format',
  'valid-padded': 'Structure intact — padded to the exact size',
  malformed: 'Malformed on purpose',
  empty: 'Zero-byte file',
};

/**
 * Right pane: the manifest, in full. Every row carries the identity a tester
 * has to match against the target's response — filename, detected type,
 * extension, declared MIME, exact size, SHA-256, objective, validity — and
 * the actions are the ones that matter after a run: single file, whole
 * bundle, JSON/CSV manifest. Skipped cells stay visible: a refusal with a
 * reason, never a silent gap.
 */
export function FixtureResults({ run, plan, onClear }: FixtureResultsProps) {
  function downloadJson() {
    if (!run) return;
    const manifest = buildManifest(run, plan);
    triggerDownload(
      new Blob([manifestToJson(manifest)], { type: 'application/json' }),
      'test-fixtures-manifest.json',
    );
  }

  function downloadCsv() {
    if (!run) return;
    const manifest = buildManifest(run, plan);
    triggerDownload(new Blob([manifestToCsv(manifest)], { type: 'text/csv' }), 'test-fixtures-manifest.csv');
  }

  function downloadBundle() {
    if (!run) return;
    const archive = bundleFixtures(run.fixtures);
    triggerDownload(new Blob([archive as BlobPart], { type: 'application/zip' }), bundleFileName());
  }

  return (
    <section className="fx-pane fx-pane--results" aria-labelledby="fx-results-title">
      <div className="fx-pane__head">
        <h2 id="fx-results-title">
          <Icon name="grid" size={16} /> Preview & manifest
        </h2>
        {run ? (
          <div className="row row--wrap" style={{ gap: 'var(--s-2)' }}>
            <button type="button" className="btn btn--accent btn--sm" onClick={downloadBundle}>
              <Icon name="zip" size={14} /> Download all (ZIP)
            </button>
            <button type="button" className="btn btn--secondary btn--sm" onClick={downloadJson}>
              JSON
            </button>
            <button type="button" className="btn btn--secondary btn--sm" onClick={downloadCsv}>
              CSV
            </button>
            <button type="button" className="btn btn--secondary btn--sm" onClick={onClear}>
              Clear
            </button>
          </div>
        ) : null}
      </div>

      {!run ? (
        <div className="fx-empty" role="status">
          <strong>No fixtures yet.</strong>
          <span>
            Pick a preset or configure the matrix, then generate — every file appears here with its
            full manifest before anything is downloaded.
          </span>
          <span>
            For deeper analysis of an existing file,{' '}
            <Link className="link-inline" to="/tools/file-inspector/">
              open File Inspector
            </Link>
            .
          </span>
        </div>
      ) : (
        <>
          <p className="fx-runmeta">
            {run.fixtures.length} files · {formatBytes(run.totalBytes)} ·{' '}
            {run.skipped.length} skipped ·{' '}
            <Link className="link-inline" to="/tools/file-inspector/">
              File Inspector
            </Link>
          </p>

          <ul className="fx-rows">
            {run.fixtures.map((fixture) => (
              <FixtureRow key={fixture.id} fixture={fixture} />
            ))}
          </ul>

          {run.skipped.length > 0 ? (
            <div className="fx-skipped">
              <h3>Skipped cells ({run.skipped.length})</h3>
              <ul>
                {run.skipped.map((skip) => (
                  <li key={`${skip.fileName}-${skip.reason}`}>
                    <code>{skip.fileName}</code>
                    <span>{skip.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

function FixtureRow({ fixture }: { fixture: GeneratedFixture }) {
  return (
    <li className="fx-row">
      <div className="fx-row__head">
        <span className="fx-row__name" title={fixture.fileName}>
          {fixture.fileName}
        </span>
        <span
          className={`fx-validity ${VALIDITY_CLASS[fixture.validity]}`}
          title={VALIDITY_TITLE[fixture.validity]}
        >
          {VALIDITY_LABEL[fixture.validity]}
        </span>
      </div>

      <dl className="fx-row__meta">
        <div>
          <dt>Template</dt>
          <dd>{fixture.templateLabel}</dd>
        </div>
        <div>
          <dt>Detected</dt>
          <dd>{fixture.naturalMime}</dd>
        </div>
        <div>
          <dt>Extension</dt>
          <dd>{fixture.extension}</dd>
        </div>
        <div>
          <dt>Declared MIME</dt>
          <dd>{fixture.declaredMime}</dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd>
            {fixture.sizeLabel} · {formatBytes(fixture.size)}
          </dd>
        </div>
        <div>
          <dt>SHA-256</dt>
          <dd className="mono" title={fixture.sha256}>
            {middleTruncate(fixture.sha256, 20)}
          </dd>
        </div>
      </dl>

      <p className="fx-row__objective">{fixture.objective}</p>

      {fixture.warnings.length > 0 ? (
        <ul className="fx-row__warnings">
          {fixture.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}

      <div className="fx-row__actions">
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={() =>
            triggerDownload(
              new Blob([fixture.bytes as BlobPart], { type: fixture.declaredMime }),
              fixture.fileName,
            )
          }
        >
          <Icon name="download" size={14} /> Download
        </button>
        <CopyButton value={fixture.fileName} label="Copy name" />
        <CopyButton value={fixture.sha256} label="Copy hash" />
        {nameRisk(fixture.fileName) ? (
          <span
            className="fx-row__risk"
            title="Browsers may rename this file on download — the ZIP bundle keeps the exact name"
          >
            <Icon name="zip" size={13} /> ZIP for exact name
          </span>
        ) : null}
      </div>
    </li>
  );
}
