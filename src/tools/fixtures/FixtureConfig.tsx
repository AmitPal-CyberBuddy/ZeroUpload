import { useState } from 'react';
import type { ReactNode } from 'react';
import type { FixturePlan, PlanEstimate, SizeSpec } from '../../lib/fixtures';
import {
  EXTENSION_AUTO,
  FILENAME_PATTERNS,
  FIXTURE_LIMITS,
  MIME_CHOICES,
  TEMPLATE_IDS,
  TEMPLATE_LABEL,
  sizeLabel,
} from '../../lib/fixtures';
import { formatBytes } from '../../lib/files/format';
import { Field, Notice, RadioGroup, Segmented, Toggle } from '../../components/ui/controls';
import { Icon } from '../../components/ui/Icon';

interface FixtureConfigProps {
  plan: FixturePlan;
  onChange: (patch: Partial<FixturePlan>) => void;
  estimate: PlanEstimate | null;
  error: string | null;
  generating: boolean;
  onGenerate: () => void;
}

const MB = 1024 * 1024;

function toggleIn<T extends string>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value];
}

function sizeKey(spec: SizeSpec): string {
  switch (spec.kind) {
    case 'limit':
      return `limit:${spec.offset}`;
    case 'multiple':
      return `multiple:${spec.factor}`;
    case 'exact':
      return `exact:${spec.bytes}`;
    default:
      return spec.kind;
  }
}

const BUILTIN_SIZES: SizeSpec[] = [
  { kind: 'natural' },
  { kind: 'empty' },
  { kind: 'limit', offset: -1 },
  { kind: 'limit', offset: 0 },
  { kind: 'limit', offset: 1 },
  { kind: 'multiple', factor: 2 },
];

/**
 * Centre pane: the matrix. Every axis is a chip row — selecting several
 * values on several axes *is* the configuration, so the cross-product preview
 * above Generate is always the truth about what a run will produce. The
 * estimate mirrors the generator's skip rules byte for byte, which is why the
 * preview can promise "N files, ~X" before a single byte is allocated.
 */
export function FixtureConfig({
  plan,
  onChange,
  estimate,
  error,
  generating,
  onGenerate,
}: FixtureConfigProps) {
  const [customExtension, setCustomExtension] = useState('');
  const [exactBytes, setExactBytes] = useState('');

  const emptyAxis =
    plan.templates.length === 0 ||
    plan.extensions.length === 0 ||
    plan.patterns.length === 0 ||
    plan.mimes.length === 0 ||
    plan.sizes.length === 0;
  const overFileCount = estimate?.overFileCount ?? false;
  const overTotalBytes = estimate?.overTotalBytes ?? false;
  const canGenerate = !emptyAxis && !overFileCount && !overTotalBytes && !generating;

  function addExtension() {
    const raw = customExtension.trim().toLowerCase();
    // Advisory extension axis: letters, digits, dot, dash, underscore; the
    // generator adds the leading dot itself.
    const cleaned = raw.replace(/^[.\s]+/g, '').replace(/[^a-z0-9._-]/g, '').slice(0, 24);
    if (!cleaned) return;
    const value = `.${cleaned}`;
    if (!plan.extensions.includes(value)) onChange({ extensions: [...plan.extensions, value] });
    setCustomExtension('');
  }

  function addExactSize() {
    const bytes = Number.parseInt(exactBytes, 10);
    if (!Number.isFinite(bytes) || bytes < 0) return;
    const spec: SizeSpec = { kind: 'exact', bytes };
    const key = sizeKey(spec);
    if (!plan.sizes.some((entry) => sizeKey(entry) === key)) {
      onChange({ sizes: [...plan.sizes, spec] });
    }
    setExactBytes('');
  }

  return (
    <section className="fx-pane fx-pane--config" aria-labelledby="fx-config-title">
      <div className="fx-pane__head">
        <h2 id="fx-config-title">
          <Icon name="sliders" size={16} /> Matrix configuration
        </h2>
      </div>

      <div className="fx-section">
        <Field
          htmlFor="fx-limit-mb"
          label="Target upload limit"
          hint={`Compared against the ${FIXTURE_LIMITS.maxBytesPerFile / MB} MB per-file cap; sizes past the cap are refused before allocation and listed as skipped.`}
        >
          <span className="fx-inputrow">
            <input
              id="fx-limit-mb"
              className="input input--sm"
              type="number"
              min={0.001}
              max={FIXTURE_LIMITS.maxBytesPerFile / MB}
              step={0.001}
              value={plan.limitBytes / MB}
              onChange={(event) => {
                const mb = Number.parseFloat(event.target.value);
                if (Number.isFinite(mb) && mb > 0) {
                  onChange({ limitBytes: Math.round(mb * MB) });
                }
              }}
            />
            <span className="fx-inputrow__suffix">MB</span>
          </span>
        </Field>
      </div>

      <div className="fx-section">
        <ChipAxis
          title="Templates"
          hint="Matched controls (bytes really are the labelled type) and labeled script markers."
        >
          {TEMPLATE_IDS.map((template) => (
            <Chip
              key={template}
              active={plan.templates.includes(template)}
              onClick={() => onChange({ templates: toggleIn(plan.templates, template) })}
            >
              {TEMPLATE_LABEL[template]}
            </Chip>
          ))}
        </ChipAxis>
      </div>

      <div className="fx-section">
        <ChipAxis
          title="Extensions"
          hint="Independent of the format: pick several to test what the filename claims."
        >
          {plan.extensions.map((extension) => (
            <Chip
              key={extension}
              active
              onRemove={
                plan.extensions.length > 1
                  ? () => onChange({ extensions: plan.extensions.filter((entry) => entry !== extension) })
                  : undefined
              }
            >
              {extension === EXTENSION_AUTO ? 'Auto (matched)' : extension}
            </Chip>
          ))}
        </ChipAxis>
        <div className="fx-inputrow">
          <label className="sr-only" htmlFor="fx-ext-custom">
            Custom extension
          </label>
          <input
            id="fx-ext-custom"
            className="input input--sm"
            placeholder=".custom"
            value={customExtension}
            onChange={(event) => setCustomExtension(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addExtension();
              }
            }}
          />
          <button type="button" className="btn btn--secondary btn--sm" onClick={addExtension}>
            Add extension
          </button>
        </div>
        <p className="fx-hint">
          Broad coverage is the point: extensions are offered regardless of any target&apos;s
          accepted list.
        </p>
      </div>

      <div className="fx-section">
        <ChipAxis title="Filename patterns" hint="How the base name is built before the extension.">
          {FILENAME_PATTERNS.map((pattern) => (
            <Chip
              key={pattern.id}
              active={plan.patterns.includes(pattern.id)}
              onClick={() => onChange({ patterns: toggleIn(plan.patterns, pattern.id) })}
            >
              {pattern.label}
            </Chip>
          ))}
        </ChipAxis>
      </div>

      <div className="fx-section">
        <ChipAxis title="Declared MIME" hint="What the header claims; the sniffed type is independent.">
          {MIME_CHOICES.map((choice) => (
            <Chip
              key={choice}
              active={plan.mimes.includes(choice)}
              onClick={() => onChange({ mimes: toggleIn(plan.mimes, choice) })}
            >
              {choice === 'natural' ? 'Natural' : choice}
            </Chip>
          ))}
        </ChipAxis>
      </div>

      <div className="fx-section">
        <ChipAxis title="Sizes" hint={`Exact byte counts; the run limit is ${formatBytes(plan.limitBytes)}.`}>
          {BUILTIN_SIZES.map((spec) => {
            const key = sizeKey(spec);
            const active = plan.sizes.some((entry) => sizeKey(entry) === key);
            return (
              <Chip
                key={key}
                active={active}
                onClick={() => {
                  const next = active
                    ? plan.sizes.filter((entry) => sizeKey(entry) !== key)
                    : [...plan.sizes, spec];
                  onChange({ sizes: next });
                }}
              >
                {sizeLabel(spec)}
              </Chip>
            );
          })}
          {plan.sizes
            .filter((spec) => spec.kind === 'exact')
            .map((spec) => (
              <Chip
                key={sizeKey(spec)}
                active
                onRemove={() =>
                  onChange({ sizes: plan.sizes.filter((entry) => sizeKey(entry) !== sizeKey(spec)) })
                }
              >
                {sizeLabel(spec)}
              </Chip>
            ))}
        </ChipAxis>
        <div className="fx-inputrow">
          <label className="sr-only" htmlFor="fx-exact-bytes">
            Exact size in bytes
          </label>
          <input
            id="fx-exact-bytes"
            className="input input--sm"
            type="number"
            min={0}
            placeholder="Exact bytes"
            value={exactBytes}
            onChange={(event) => setExactBytes(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addExactSize();
              }
            }}
          />
          <button type="button" className="btn btn--secondary btn--sm" onClick={addExactSize}>
            Add size
          </button>
        </div>
      </div>

      <div className="fx-section">
        <Segmented
          label="Size mode"
          value={plan.sizeMode}
          onChange={(value) => onChange({ sizeMode: value as FixturePlan['sizeMode'] })}
          options={[
            { value: 'natural', label: 'Natural sizes' },
            { value: 'pad', label: 'Pad to exact' },
            { value: 'truncate', label: 'Cut to exact' },
          ]}
        />
        <p className="fx-hint">
          {plan.sizeMode === 'pad'
            ? 'Padding stays valid: newlines in text, after-%%EOF lines in PDF, patched headers in images.'
            : plan.sizeMode === 'truncate'
              ? 'Cutting deliberately breaks signatures: truncated byte streams, half structures.'
              : 'Natural mode: only natural and empty sizes produce files — boundary specs are listed as skipped.'}
        </p>
      </div>

      <div className="fx-section">
        <RadioGroup
          legend="Content marker"
          name="fx-marker"
          value={plan.marker}
          onChange={(value) => onChange({ marker: value as FixturePlan['marker'] })}
        options={[
          { value: 'none', label: 'None', hint: 'Native or minimal content only.' },
          {
            value: 'canary',
            label: 'Canary',
            hint: 'An inert unique string — proves the file travelled intact.',
          },
          {
            value: 'active',
            label: 'Active diagnostic',
            hint: 'Inert visible values in HTML/SVG/PDF/XML/CSV/XLSX — canary values only, never scripts.',
          },
        ]}
      />
      </div>

      {plan.templates.includes('eicar') ? (
        <div className="fx-section">
          <Toggle
            label="Include EICAR test file"
            hint="Opt-in. The 68-byte antivirus test string; antivirus on this machine may quarantine it."
            checked={plan.eicarOptIn}
            onChange={(checked) => onChange({ eicarOptIn: checked })}
          />
        </div>
      ) : null}

      {plan.templates.includes('zip') ? (
        <div className="fx-section">
          <h3 className="fx-section__sub">
            <Icon name="zip" size={15} /> Archive fixture options
          </h3>
          <Segmented
            label="Entry names"
            value={plan.archive.names}
            onChange={(value) =>
              onChange({ archive: { ...plan.archive, names: value === 'traversal' ? 'traversal' : 'plain' } })
            }
            options={[
              { value: 'plain', label: 'Plain' },
              { value: 'traversal', label: 'Traversal-style' },
            ]}
          />
          <div className="fx-grid3">
            <Field htmlFor="fx-archive-entries" label="Entries">
              <input
                id="fx-archive-entries"
                className="input input--sm"
                type="number"
                min={1}
                max={FIXTURE_LIMITS.archive.maxEntries}
                value={plan.archive.entries}
                onChange={(event) =>
                  onChange({
                    archive: {
                      ...plan.archive,
                      entries: Math.max(1, Math.min(FIXTURE_LIMITS.archive.maxEntries, Number(event.target.value) || 1)),
                    },
                  })
                }
              />
            </Field>
            <Field htmlFor="fx-archive-depth" label="Nesting depth">
              <input
                id="fx-archive-depth"
                className="input input--sm"
                type="number"
                min={1}
                max={FIXTURE_LIMITS.archive.maxDepth}
                value={plan.archive.depth}
                onChange={(event) =>
                  onChange({
                    archive: {
                      ...plan.archive,
                      depth: Math.max(1, Math.min(FIXTURE_LIMITS.archive.maxDepth, Number(event.target.value) || 1)),
                    },
                  })
                }
              />
            </Field>
            <Field htmlFor="fx-archive-pad" label="Pad bytes / entry">
              <input
                id="fx-archive-pad"
                className="input input--sm"
                type="number"
                min={0}
                max={1024 * 1024}
                step={256}
                value={plan.archive.padBytes}
                onChange={(event) =>
                  onChange({
                    archive: {
                      ...plan.archive,
                      padBytes: Math.max(0, Math.min(1024 * 1024, Number(event.target.value) || 0)),
                    },
                  })
                }
              />
            </Field>
          </div>
          <p className="fx-hint">
            Caps: {FIXTURE_LIMITS.archive.maxEntries} entries, depth{' '}
            {FIXTURE_LIMITS.archive.maxDepth}, ratio {FIXTURE_LIMITS.archive.maxRatio}:1,{' '}
            {FIXTURE_LIMITS.maxBytesPerFile / MB} MB expanded. Traversal names carry inert bytes and
            are never extracted here.
          </p>
        </div>
      ) : null}

      <div className="fx-preview" data-testid="fx-preview">
        <p>
          <strong>{estimate ? estimate.files : 0} files</strong>
          {estimate && estimate.skippedCells > 0 ? ` · ${estimate.skippedCells} skipped` : ''}
          {estimate ? <> · ~{formatBytes(estimate.estimatedBytes)} total</> : null}
        </p>
        <p className="fx-preview__caps">
          Caps: {FIXTURE_LIMITS.maxFilesPerRun} files/run ·{' '}
          {FIXTURE_LIMITS.maxBytesPerFile / MB} MB/file ·{' '}
          {FIXTURE_LIMITS.maxTotalBytes / MB} MB/run
        </p>
      </div>

      {emptyAxis ? (
        <Notice tone="warn" title="Every axis needs a value" announce>
          Select at least one template, extension, pattern, MIME and size before generating.
        </Notice>
      ) : null}
      {overFileCount && estimate ? (
        <Notice tone="warn" title="Over the file cap" announce>
          The matrix expands to {estimate.cellCount} cells; the cap is{' '}
          {FIXTURE_LIMITS.maxFilesPerRun} — and it counts cells the generator would skip. Remove a
          template, extension or size to come back under it.
        </Notice>
      ) : null}
      {overTotalBytes && estimate ? (
        <Notice tone="warn" title="Over the run cap" announce>
          This matrix would total ~{formatBytes(estimate.estimatedBytes)}; the cap is{' '}
          {formatBytes(FIXTURE_LIMITS.maxTotalBytes)}. Lower the limit or remove size steps.
        </Notice>
      ) : null}
      {error ? (
        <Notice tone="danger" title="Generation refused" announce>
          {error}
        </Notice>
      ) : null}

      <div className="fx-generate">
        <button
          type="button"
          className="btn btn--accent"
          disabled={!canGenerate}
          onClick={onGenerate}
        >
          <Icon name="terminal" size={15} />
          {generating ? 'Generating…' : `Generate ${estimate ? estimate.files : 0} files`}
        </button>
        <span className="fx-generate__note">
          Local only — nothing leaves this browser.
        </span>
      </div>
    </section>
  );
}

function ChipAxis({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <div className="fx-axis">
      <p className="fx-axis__title">{title}</p>
      <div className="fx-chips" role="group" aria-label={title}>
        {children}
      </div>
      <p className="fx-hint">{hint}</p>
    </div>
  );
}

function Chip({
  active,
  onClick,
  onRemove,
  children,
}: {
  active: boolean;
  onClick?: () => void;
  onRemove?: () => void;
  children: ReactNode;
}) {
  if (onRemove) {
    return (
      <span className={`fx-chip is-active`}>
        {children}
        <button type="button" className="fx-chip__x" aria-label={`Remove ${String(children)}`} onClick={onRemove}>
          ×
        </button>
      </span>
    );
  }
  return (
    <button
      type="button"
      className={`fx-chip${active ? ' is-active' : ''}`}
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
