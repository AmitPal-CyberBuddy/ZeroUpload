import { useEffect, useRef, useState } from 'react';

import { RunAction } from '../../components/tool/RunAction';
import { ToolLayout, Settings } from '../../components/tool/ToolLayout';
import { FileDrop } from '../../components/file/FileDrop';
import { FileCard } from '../../components/tool/FileCard';
import { StageTimeline } from '../../components/tool/StageTimeline';
import { ResultPanel } from '../../components/tool/ResultPanel';
import { Field, Notice, RangeField, Segmented } from '../../components/ui/controls';
import { Icon } from '../../components/ui/Icon';
import { Progress } from '../../components/ui/Progress';
import { Outcome } from '../../components/tool/Outcome';
import { assertWithinSize, toToolError, ToolError } from '../../lib/files/errors';
import { assertPageBudget, OPERATION_BUDGETS } from '../../lib/files/budget';
import { formatBytes, formatCount, formatPercent, outputName, savingsPercent } from '../../lib/files/format';
import { useRunControl } from '../../hooks/useRunControl';
import { useToast } from '../../hooks/useToast';
import { toolDefinition } from '../../registry/useToolDefinition';

const tool = toolDefinition('pdf-compressor');

interface Preset {
  id: string;
  label: string;
  quality: number;
  maxDimension: number;
}

const PRESETS: Preset[] = [
  { id: 'balanced', label: 'Balanced', quality: 72, maxDimension: 1800 },
  { id: 'aggressive', label: 'Aggressive', quality: 55, maxDimension: 1400 },
  { id: 'max', label: 'Max savings', quality: 40, maxDimension: 1000 },
];

interface CompressedResult {
  blob: Blob;
  imagesCompressed: number;
  imagesSkipped: number;
}

export default function PdfCompressorTool() {
  const [file, setFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState<'reading' | 'processing' | 'done' | null>(null);
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);
  const [result, setResult] = useState<CompressedResult | null>(null);
  const [preset, setPreset] = useState('balanced');
  const [quality, setQuality] = useState(72);
  const [maxDimension, setMaxDimension] = useState(1800);
  const { toast } = useToast();
  const runControl = useRunControl();
  const cancelRun = useRef(runControl.cancel);
  const loadGeneration = useRef(0);
  const loadController = useRef<AbortController | null>(null);

  const cancelLoad = () => {
    loadGeneration.current += 1;
    loadController.current?.abort();
    setLoading(false);
  };

  useEffect(() => () => {
    loadGeneration.current += 1;
    loadController.current?.abort();
    cancelRun.current();
  }, []);

  const clear = () => {
    // An in-flight describe must not resurrect the file the user just cleared.
    cancelLoad();
    runControl.cancel();
    setFile(null);
    setPageCount(0);
    setResult(null);
    setError(null);
    setProgress(0);
    setStage(null);
  };

  const load = async (next: File) => {
    const generation = ++loadGeneration.current;
    const isCurrent = () => generation === loadGeneration.current;
    const controller = new AbortController();
    loadController.current?.abort();
    loadController.current = controller;
    setLoading(true);
    setError(null);
    setResult(null);
    // Changing the source invalidates any result or in-flight operation for the
    // previous file. Abort immediately rather than waiting for describePdf.
    runControl.cancel();
    try {
      assertWithinSize(next, 'pdf');
      if (next.type !== 'application/pdf' && !/\.pdf$/i.test(next.name)) {
        throw new ToolError('unsupported-type', `${next.name} is not a PDF.`);
      }
      const { describePdf } = await import('../../lib/pdf/pdf');
      if (!isCurrent()) return;
      const pages = await describePdf(next, { signal: controller.signal });
      if (!isCurrent()) return;
      assertPageBudget(pages.length, OPERATION_BUDGETS.pdfCompress);
      setPageCount(pages.length);
      setFile(next);
      setProgress(0);
      setStage(null);
    } catch (err) {
      if (!isCurrent()) return;
      const toolError = toToolError(err);
      if (controller.signal.aborted || toolError.code === 'cancelled') return;
      setError({ message: toolError.message, hint: toolError.hint });
      setFile(null);
      setPageCount(0);
    } finally {
      if (isCurrent()) {
        loadController.current = null;
        setLoading(false);
      }
    }
  };

  const run = async () => {
    if (!file) return;
    cancelLoad();
    setBusy(true);
    const signal = runControl.begin();
    setError(null);
    setResult(null);
    setProgress(0);
    setStage('reading');
    try {
      const { compressPdf, pdfBytesToBlob } = await import('../../lib/pdf/pdf');
      if (signal.aborted) throw new ToolError('cancelled', 'Processing was cancelled.', 'Nothing was downloaded.');
      setStage('processing');
      const compressed = await compressPdf(
        file,
        { quality: quality / 100, maxDimension },
        { signal, onProgress: setProgress },
      );
      // Cancellation can race a main-thread fallback or a worker result already
      // in flight. Neither may publish a file after the user pressed Cancel.
      if (signal.aborted) throw new ToolError('cancelled', 'Processing was cancelled.', 'Nothing was downloaded.');
      const blob = pdfBytesToBlob(compressed.bytes);
      setResult({
        blob,
        imagesCompressed: compressed.compression.imagesCompressed,
        imagesSkipped: compressed.compression.imagesSkipped,
      });
      setStage('done');
      if (blob.size < file.size) toast('PDF compressed locally', 'success');
      else if (blob.size === file.size) toast('No size reduction — the original was already compact', 'default');
      else toast('The rewritten PDF is larger; the size comparison below shows the real result', 'default');
    } catch (err) {
      const toolError = toToolError(err);
      if (toolError.code === 'cancelled' || signal.aborted) {
        setStage(null);
        setProgress(0);
        toast('Cancelled — nothing was saved', 'default');
      } else {
        setError({ message: toolError.message, hint: toolError.hint });
        setStage(null);
      }
    } finally {
      runControl.finish();
      setBusy(false);
    }
  };

  const applyPreset = (id: string) => {
    const next = PRESETS.find((item) => item.id === id);
    if (!next) return;
    setPreset(id);
    setQuality(next.quality);
    setMaxDimension(next.maxDimension);
    setResult(null);
  };

  const saved = file && result ? savingsPercent(file.size, result.blob.size) : 0;
  const resultTitle = !result
    ? ''
    : result.blob.size < file!.size
      ? `Compressed · ${formatPercent(saved / 100)} smaller`
      : result.blob.size === file!.size
        ? 'No size reduction'
        : 'Output is larger';

  return (
    <ToolLayout
      tool={tool}
      aside={
        file ? (
          <Settings
            title="Compression"
            footer={
              <RunAction
                label="Compress PDF"
                busyLabel="Compressing…"
                icon="compress"
                busy={busy}
                disabled={!file}
                onRun={run}
                onCancel={runControl.cancel}
                cancellable={runControl.cancellable}
              />
            }
          >
            <Field label="Preset">
              <Segmented
                label="Compression preset"
                value={preset}
                onChange={applyPreset}
                options={PRESETS.map((item) => ({ value: item.id, label: item.label, disabled: busy }))}
              />
            </Field>

            <RangeField
              label="Image quality"
              min={30}
              max={90}
              value={quality}
              disabled={busy}
              onChange={(value) => {
                setQuality(value);
                setPreset('custom');
                setResult(null);
              }}
              format={(value) => `${value}`}
              hint="Lower quality saves more bytes, but fine text inside scans can soften."
            />

            <RangeField
              label="Max image dimension"
              min={600}
              max={3000}
              step={100}
              value={maxDimension}
              disabled={busy}
              onChange={(value) => {
                setMaxDimension(value);
                setPreset('custom');
                setResult(null);
              }}
              format={(value) => `${value}px`}
              hint="The longest edge of each re-encoded image. Smaller images are never upscaled."
            />

            <Outcome
              rows={[
                { label: 'Pages', value: formatCount(pageCount, 'page') },
                { label: 'Input size', value: formatBytes(file.size) },
                { label: 'Page content', value: 'Text & vectors kept' },
                { label: 'Images', value: 'JPEG re-encoded' },
              ]}
              note="Only supported embedded images are changed. Transparent and unusual image streams are left untouched."
            />
          </Settings>
        ) : null
      }
    >
      <div className="tool-body">
        {!file ? (
          <>
            <FileDrop
              handoffTarget="pdf-compressor"
              accept="application/pdf,.pdf"
              onFiles={(files) => void load(files[0])}
              onError={(message) => setError({ message })}
              title="Drop a PDF to compress"
              hint="Up to 200 MB and 300 pages. Image-heavy documents usually have the most to save."
              icon="compress"
              disabled={busy}
            />
            {loading ? (
              <div className="row row--between row--wrap" role="status">
                <span>Reading document…</span>
                <button type="button" className="btn btn--ghost btn--sm" onClick={clear}>
                  Cancel reading
                </button>
              </div>
            ) : null}
            {error ? (
              <Notice tone="danger" title="Could not open this file">
                {error.message}
                {error.hint ? <div className="hint">{error.hint}</div> : null}
              </Notice>
            ) : null}
            <div className="workspace-notes">
              <div>
                <Icon name="cpu" size={15} />
                <strong>Images, not pages</strong>
                <p>
                  Embedded JPEG, RGB and grayscale images are re-encoded one at a time. Pages are not
                  rasterised, so selectable text and vector graphics stay in place.
                </p>
              </div>
              <div>
                <Icon name="alert" size={15} />
                <strong>Not every PDF shrinks</strong>
                <p>
                  A text-only or already-optimised document may save nothing. The result always shows the
                  actual before-and-after size rather than promising a reduction.
                </p>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="row row--between row--wrap">
              <span className="section-title">Document</span>
              <button type="button" className="btn btn--ghost btn--sm" onClick={clear} disabled={busy}>
                <Icon name="x" size={13} /> Clear
              </button>
            </div>

            <FileCard file={file} subtitle={formatCount(pageCount, 'page')} onRemove={busy ? undefined : clear} />

            <Notice tone="warn" title="Keep the original">
              Re-encoding images is irreversible. Rewriting the PDF also invalidates digital signatures;
              check forms, links and bookmarks in the output before relying on it.
            </Notice>

            {stage ? (
              <StageTimeline
                stages={['Reading', 'Compressing images', 'Complete']}
                states={
                  stage === 'reading'
                    ? ['active', 'idle', 'idle']
                    : stage === 'processing'
                      ? ['done', 'active', 'idle']
                      : ['done', 'done', 'done']
                }
              />
            ) : null}

            {busy ? <Progress value={progress} label="PDF compression progress" /> : null}

            {error ? (
              <Notice tone="danger" title="Compression failed">
                {error.message}
                {error.hint ? <div className="hint">{error.hint}</div> : null}
              </Notice>
            ) : null}

            {result ? (
              <ResultPanel
                title={resultTitle}
                badge={
                  <span className="badge">
                    {formatCount(result.imagesCompressed, 'image')} optimized
                  </span>
                }
                originalBytes={file.size}
                outputBlob={result.blob}
                filename={outputName(file.name, 'pdf', 'compressed')}
                showPreview={false}
                onRerun={run}
                onReset={clear}
                downloadLabel="Download compressed PDF"
                note={
                  result.imagesCompressed === 0 ? (
                    <Notice tone="default" title="No supported images were made smaller">
                      This document may be text-only, already optimized, or use transparent or unusual image
                      formats this tool leaves untouched. Try a lower quality or dimension if supported images
                      were skipped.
                    </Notice>
                  ) : result.imagesSkipped > 0 ? (
                    <p className="hint">
                      {formatCount(result.imagesSkipped, 'supported image')} left unchanged because the
                      replacement was not smaller or could not be decoded.
                    </p>
                  ) : undefined
                }
              />
            ) : (
              <div className="preview-placeholder">
                <Icon name="compress" size={22} />
                <p>
                  Choose a preset or tune quality and dimensions, then compress. Nothing is processed until
                  you press the button.
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </ToolLayout>
  );
}
