import { describe, expect, it } from 'vitest';
import { unzipSync, unzlibSync, strFromU8 } from 'fflate';
import { decode as decodeJpeg } from 'jpeg-js';
import {
  applySizeWithLimit,
  bundleFixtures,
  bundleNamesFor,
  buildManifest,
  buildTemplate,
  buildFileName,
  baseNamesFor,
  estimatePlan,
  expandPlan,
  FIXTURE_LIMITS,
  FixtureLimitError,
  generateFixtures,
  manifestToCsv,
  manifestToJson,
  nameRisk,
  sizeLabel,
  targetBytesFor,
  CANARY,
  EICAR_STRING,
  type FixturePlan,
  type SizeSpec,
} from '../src/lib/fixtures';
import { buildFixtureZip } from '../src/lib/fixtures/templates/archives';

/* ------------------------------- helpers -------------------------------- */

function basePlan(overrides: Partial<FixturePlan> = {}): FixturePlan {
  return {
    templates: ['png'],
    extensions: ['.png'],
    patterns: ['plain'],
    mimes: ['natural'],
    sizes: [{ kind: 'natural' }],
    sizeMode: 'pad',
    marker: 'canary',
    limitBytes: 1024,
    eicarOptIn: false,
    archive: { names: 'plain', entries: 4, depth: 1, padBytes: 0 },
    ...overrides,
  };
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/* -------------------------------- templates ----------------------------- */

describe('image templates', () => {
  it('builds a structurally valid PNG with a tEXt canary', () => {
    const png = buildTemplate('png', { marker: 'canary', archive: basePlan().archive }).bytes;
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    // IHDR declares 16x16 RGBA.
    expect(new DataView(png.buffer, png.byteOffset).getUint32(16, false)).toBe(16);
    expect(new DataView(png.buffer, png.byteOffset).getUint32(20, false)).toBe(16);
    // tEXt chunk carries the canary; IEND terminates the stream.
    expect(text(png)).toContain('Comment');
    expect(text(png)).toContain(CANARY);
    // latin1 maps bytes 1:1, so string offsets are byte offsets.
    const latin1 = new TextDecoder('latin1').decode(png);
    expect(latin1.lastIndexOf('IEND')).toBe(latin1.length - 8); // length(4) + type + CRC(4)
    // The IDAT actually inflates to 16 scanlines of 1+64 bytes.
    const idatAt = latin1.indexOf('IDAT');
    const idatLen = new DataView(png.buffer, png.byteOffset).getUint32(idatAt - 4, false);
    const raw = unzlibSync(png.subarray(idatAt + 4, idatAt + 4 + idatLen));
    expect(raw.length).toBe(16 * (1 + 16 * 4));
  });

  it('builds a JPEG that jpeg-js can decode, with a COM canary', () => {
    const jpeg = buildTemplate('jpeg', { marker: 'canary', archive: basePlan().archive }).bytes;
    expect([...jpeg.subarray(0, 2)]).toEqual([0xff, 0xd8]);
    expect([...jpeg.subarray(jpeg.length - 2)]).toEqual([0xff, 0xd9]);
    const decoded = decodeJpeg(Buffer.from(jpeg), { useTArray: true });
    expect(decoded.width).toBe(16);
    expect(decoded.height).toBe(16);
    const comments = (decoded as unknown as { comments?: string[] }).comments ?? [];
    expect(comments.join('\n')).toContain(CANARY);
  });

  it('builds a GIF whose comment extension carries the canary', () => {
    const gif = buildTemplate('gif', { marker: 'canary', archive: basePlan().archive }).bytes;
    expect(text(gif.subarray(0, 6))).toMatch(/^GIF8[79]a$/);
    expect(gif[gif.length - 1]).toBe(0x3b);
    // 0x21 0xFE is the comment extension introducer.
    expect(gif.indexOf(0x21, 6)).toBeGreaterThan(0);
    expect(text(gif)).toContain(CANARY);
  });

  it('builds a BMP whose file-size field matches its length', () => {
    const bmp = buildTemplate('bmp', { marker: 'none', archive: basePlan().archive }).bytes;
    expect(text(bmp.subarray(0, 2))).toBe('BM');
    const size = new DataView(bmp.buffer, bmp.byteOffset).getUint32(2, true);
    expect(size).toBe(bmp.length);
    // No text channel: markerApplied is false even for a canary request.
    const canaryBmp = buildTemplate('bmp', { marker: 'canary', archive: basePlan().archive });
    expect(canaryBmp.markerApplied).toBe(false);
  });

  it('builds a TIFF with an ImageDescription canary', () => {
    const tiff = buildTemplate('tiff', { marker: 'canary', archive: basePlan().archive }).bytes;
    expect([...tiff.subarray(0, 4)]).toEqual([0x49, 0x49, 0x2a, 0x00]);
    expect(text(tiff)).toContain(CANARY);
  });

  it('builds SVG, with the script marker only in active mode', () => {
    const plain = text(buildTemplate('svg', { marker: 'canary', archive: basePlan().archive }).bytes);
    expect(plain.startsWith('<svg')).toBe(true);
    expect(plain).toContain(CANARY);
    expect(plain).not.toContain('<script');

    const active = text(buildTemplate('svg', { marker: 'active', archive: basePlan().archive }).bytes);
    expect(active).toContain('<script');
    expect(active).toContain('__ZEROUPLOAD_CANARY');
  });
});

describe('document templates', () => {
  it('builds a PDF whose startxref points at a real xref table', () => {
    const pdf = text(buildTemplate('pdf', { marker: 'canary', archive: basePlan().archive }).bytes);
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    const match = pdf.match(/startxref\n(\d+)\n%%EOF/);
    expect(match).not.toBeNull();
    expect(pdf.slice(Number(match![1]), Number(match![1]) + 4)).toBe('xref');
    expect(pdf).toContain(CANARY);
  });

  it('adds an inert OpenAction only in active mode', () => {
    const active = text(buildTemplate('pdf', { marker: 'active', archive: basePlan().archive }).bytes);
    expect(active).toContain('/OpenAction');
    expect(active).toContain('/JavaScript');
    expect(active).toContain('app.alert');
    expect(active).not.toContain('eval(');
  });

  it('builds CSV with CRLF rows and arithmetic-only formula probes', () => {
    const csv = text(buildTemplate('csv', { marker: 'active', archive: basePlan().archive }).bytes);
    expect(csv).toContain('\r\n');
    expect(csv).toContain('=2+2');
    expect(csv).toContain('+1+1');
    // The canonical dangerous forms are absent by construction.
    expect(csv.toLowerCase()).not.toContain('cmd');
    expect(csv).not.toContain('HYPERLINK');
  });

  it('keeps the XML active probe pointed at a .invalid host, never file://', () => {
    const xml = text(buildTemplate('xml', { marker: 'active', archive: basePlan().archive }).bytes);
    expect(xml).toContain('zeroupload-canary.invalid');
    expect(xml).not.toContain('file://');
    expect(xml).not.toContain('/etc/passwd');
  });

  it('builds DOCX and XLSX packages with the expected parts', () => {
    const docx = buildTemplate('docx', { marker: 'canary', archive: basePlan().archive }).bytes;
    const docxParts = unzipSync(docx);
    expect(Object.keys(docxParts)).toContain('word/document.xml');
    expect(strFromU8(docxParts['word/document.xml'])).toContain(CANARY);

    const xlsx = buildTemplate('xlsx', { marker: 'active', archive: basePlan().archive }).bytes;
    const xlsxParts = unzipSync(xlsx);
    expect(Object.keys(xlsxParts)).toContain('xl/worksheets/sheet1.xml');
    expect(strFromU8(xlsxParts['xl/worksheets/sheet1.xml'])).toContain('<f>=2+2</f>');
  });

  it('builds script-label markers that only echo the canary', () => {
    const php = text(buildTemplate('php', { marker: 'none', archive: basePlan().archive }).bytes);
    expect(php.startsWith('<?php')).toBe(true);
    expect(php).toContain(CANARY);
    // No execution primitive exists in the marker.
    expect(php).not.toMatch(/system|exec|passthru|shell/i);

    const cgi = text(buildTemplate('cgi', { marker: 'none', archive: basePlan().archive }).bytes);
    expect(cgi.startsWith('#!/usr/bin/perl')).toBe(true);
    expect(cgi).toContain(CANARY);
  });

  it('generates EICAR byte-exact at 68 bytes', () => {
    const eicar = buildTemplate('eicar', { marker: 'none', archive: basePlan().archive }).bytes;
    expect(eicar.length).toBe(68);
    expect(text(eicar)).toBe(EICAR_STRING);
    expect(EICAR_STRING.length).toBe(68);
  });
});

/* -------------------------------- archives ------------------------------ */

describe('bounded archive fixtures', () => {
  const archivePlan = (entries: number, depth: number, padBytes: number, names: 'plain' | 'traversal' = 'plain') =>
    basePlan({
      templates: ['zip'],
      marker: 'canary',
      archive: { names, entries, depth, padBytes },
    });

  it('keeps traversal-style entry names verbatim', async () => {
    const run = await generateFixtures(archivePlan(3, 1, 0, 'traversal'));
    expect(run.fixtures).toHaveLength(1);
    const entries = Object.keys(unzipSync(run.fixtures[0].bytes));
    expect(entries.some((name) => name.includes('../'))).toBe(true);
  });

  it('nests to the requested depth and stays inside the entry cap', async () => {
    const run = await generateFixtures(archivePlan(2, 3, 0));
    const outer = unzipSync(run.fixtures[0].bytes);
    expect(Object.keys(outer)).toContain('nested/level-3.zip');
    const middle = unzipSync(outer['nested/level-3.zip']);
    expect(Object.keys(middle)).toContain('nested/level-2.zip');
    const inner = unzipSync(middle['nested/level-2.zip']);
    expect(Object.keys(inner).some((name) => name.startsWith('entry-'))).toBe(true);
  });

  it('refuses more than the entry cap', () => {
    expect(() => buildFixtureZip({ names: 'plain', entries: 513, depth: 1, padBytes: 0 })).toThrow(
      FixtureLimitError,
    );
  });

  it('refuses nesting past the depth cap', () => {
    expect(() => buildFixtureZip({ names: 'plain', entries: 1, depth: 7, padBytes: 0 })).toThrow(
      FixtureLimitError,
    );
  });

  it('refuses padding that would expand past the size cap', () => {
    expect(() =>
      buildFixtureZip({ names: 'plain', entries: 512, depth: 1, padBytes: 200 * 1024 }),
    ).toThrow(FixtureLimitError);
  });

  it('refuses a compression ratio past the bomb line', () => {
    // 50 entries x 1 MB of zeros: ~52 MB expanded (under the 64 MB cap) but
    // compresses far beyond 100:1 — the bomb line, not the size line, refuses.
    expect(() =>
      buildFixtureZip({ names: 'plain', entries: 50, depth: 1, padBytes: 1024 * 1024 }),
    ).toThrow(/ratio/i);
  });

  it('stays within the ratio cap for a bomb-shaped request that fits the caps', () => {
    // Under both size and ratio caps: small entries, zero padding.
    const zip = buildFixtureZip({ names: 'plain', entries: 10, depth: 1, padBytes: 4096 });
    const raw = 10 * (96 + 4096);
    expect(raw / zip.length).toBeLessThanOrEqual(FIXTURE_LIMITS.archive.maxRatio);
  });
});

/* ---------------------------------- sizes ------------------------------- */

describe('exact-size modes', () => {
  const png = buildTemplate('png', { marker: 'none', archive: basePlan().archive }).bytes;

  it('labels and resolves every size spec', () => {
    expect(sizeLabel({ kind: 'limit', offset: -1 })).toBe('limit − 1');
    expect(sizeLabel({ kind: 'multiple', factor: 2 })).toBe('2× limit');
    expect(targetBytesFor({ kind: 'limit', offset: 1 }, 1000)).toBe(1001);
    expect(targetBytesFor({ kind: 'natural' }, 1000)).toBeNull();
  });

  it('pads a PNG to an exact byte count and says so honestly', () => {
    const spec: SizeSpec = { kind: 'exact', bytes: 8192 };
    const result = applySizeWithLimit(png, spec, 'pad', 'png', { limitBytes: 1024 });
    expect('skip' in result).toBe(false);
    if ('skip' in result) return;
    expect(result.bytes.length).toBe(8192);
    expect(result.validity).toBe('valid-padded');
    expect(result.warnings.join(' ')).toMatch(/trailing bytes/);
    // Original structure still intact at the head.
    expect([...result.bytes.subarray(0, 8)]).toEqual([...png.subarray(0, 8)]);
  });

  it('pads text with newlines and keeps it valid', () => {
    const txt = buildTemplate('txt', { marker: 'none', archive: basePlan().archive }).bytes;
    const result = applySizeWithLimit(txt, { kind: 'exact', bytes: 4096 }, 'pad', 'txt', {
      limitBytes: 1024,
    });
    expect('skip' in result).toBe(false);
    if ('skip' in result) return;
    expect(result.bytes.length).toBe(4096);
    expect(result.validity).toBe('valid');
    expect(result.bytes[4095]).toBe(0x0a);
  });

  it('updates the BMP file-size field when padding', () => {
    const bmp = buildTemplate('bmp', { marker: 'none', archive: basePlan().archive }).bytes;
    const result = applySizeWithLimit(bmp, { kind: 'exact', bytes: 4096 }, 'pad', 'bmp', {
      limitBytes: 1024,
    });
    expect('skip' in result).toBe(false);
    if ('skip' in result) return;
    expect(result.validity).toBe('valid');
    const declared = new DataView(
      result.bytes.buffer,
      result.bytes.byteOffset,
    ).getUint32(2, true);
    expect(declared).toBe(4096);
  });

  it('truncates binaries into honestly malformed output', () => {
    const result = applySizeWithLimit(png, { kind: 'exact', bytes: 40 }, 'truncate', 'png', {
      limitBytes: 1024,
    });
    expect('skip' in result).toBe(false);
    if ('skip' in result) return;
    expect(result.bytes.length).toBe(40);
    expect(result.validity).toBe('malformed');
  });

  it('produces a zero-byte file for the empty spec', () => {
    const result = applySizeWithLimit(png, { kind: 'empty' }, 'pad', 'png', { limitBytes: 1024 });
    expect('skip' in result).toBe(false);
    if ('skip' in result) return;
    expect(result.bytes.length).toBe(0);
    expect(result.validity).toBe('empty');
  });

  it('skips impossible combinations instead of faking them', () => {
    const shrink = applySizeWithLimit(png, { kind: 'exact', bytes: 10 }, 'pad', 'png', {
      limitBytes: 1024,
    });
    expect('skip' in shrink && shrink.skip).toMatch(/cannot shrink/);

    const grow = applySizeWithLimit(png, { kind: 'exact', bytes: 100000 }, 'truncate', 'png', {
      limitBytes: 1024,
    });
    expect('skip' in grow && grow.skip).toMatch(/cannot grow/);

    const overCap = applySizeWithLimit(
      png,
      { kind: 'exact', bytes: FIXTURE_LIMITS.maxBytesPerFile + 1 },
      'pad',
      'png',
      { limitBytes: 1024 },
    );
    expect('skip' in overCap && overCap.skip).toMatch(/per-file cap/);
  });
});

/* -------------------------------- filenames ----------------------------- */

describe('filename matrix', () => {
  it('builds every pattern into a deterministic name', () => {
    expect(buildFileName('plain', 'canary', '.png')).toBe('canary.png');
    expect(buildFileName('case', 'Canary-Test', '.png')).toBe('CANARY-TEST.PNG');
    expect(buildFileName('trailing-dot', 'canary', '.png')).toBe('canary.png.');
    expect(buildFileName('trailing-space', 'canary', '.png')).toBe('canary.png ');
    expect(buildFileName('ads', 'canary', '.png')).toBe('canary.png:zone.identifier');
    expect(buildFileName('plain', 'canary', '.php.png')).toBe('canary.php.png');
  });

  it('produces multi-name patterns for reserved and traversal classes', () => {
    expect(baseNamesFor('reserved')).toEqual(['CON', 'NUL', 'COM1']);
    expect(baseNamesFor('traversal')).toHaveLength(2);
    expect(baseNamesFor('traversal')[0]).toContain('../');
  });

  it('flags names a browser would rename on download', () => {
    expect(nameRisk('canary.png')).toBe(false);
    expect(nameRisk('../../canary.png')).toBe(true);
    expect(nameRisk('canary.png.')).toBe(true);
    expect(nameRisk('CON.png')).toBe(true);
    expect(nameRisk(`${'a'.repeat(260)}.png`)).toBe(true);
    expect(nameRisk('canary\r\n.png')).toBe(true);
  });
});

/* ------------------------------- generation ----------------------------- */

describe('plan expansion and generation', () => {
  it('expands the matrix in a stable order', () => {
    const plan = basePlan({
      templates: ['png', 'pdf'],
      extensions: ['.png', '.php'],
      patterns: ['plain'],
      mimes: ['natural', 'application/octet-stream'],
      sizes: [{ kind: 'natural' }, { kind: 'empty' }],
    });
    expect(expandPlan(plan)).toHaveLength(2 * 2 * 1 * 2 * 2);
    expect(planCellCountSafe(plan)).toBe(16);
  });

  it('generates one fixture per cell with hash, objective and warnings', async () => {
    const plan = basePlan({
      extensions: ['.png', '.php'],
      mimes: ['natural', 'application/octet-stream'],
    });
    const run = await generateFixtures(plan);
    expect(run.fixtures).toHaveLength(4);
    for (const fixture of run.fixtures) {
      expect(fixture.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(fixture.size).toBe(fixture.bytes.length);
      expect(fixture.objective.length).toBeGreaterThan(20);
    }
    // The mismatch cells explain themselves.
    const phpCell = run.fixtures.find((f) => f.extension === '.php')!;
    expect(phpCell.objective).toMatch(/name or content/);
    const octetCell = run.fixtures.find((f) => f.declaredMime === 'application/octet-stream')!;
    expect(octetCell.warnings.join(' ')).toMatch(/mismatch is the test/);
  });

  it('is deterministic: the same plan hashes identically twice', async () => {
    const plan = basePlan({ templates: ['zip', 'jpeg', 'docx'], extensions: ['.bin'] });
    const first = await generateFixtures(plan);
    const second = await generateFixtures(plan);
    expect(second.fixtures.map((f) => f.sha256)).toEqual(first.fixtures.map((f) => f.sha256));
  });

  it('refuses a run past the file cap before building anything', async () => {
    const plan = basePlan({
      templates: ['png', 'pdf', 'txt'],
      extensions: ['.a', '.b', '.c', '.d', '.e', '.f'],
      patterns: ['plain', 'case', 'unicode'],
      mimes: ['natural', 'application/octet-stream'],
      sizes: [{ kind: 'natural' }, { kind: 'empty' }, { kind: 'limit', offset: 1 }],
    });
    // 3 templates x 3 patterns x 6 extensions x 2 mimes x 3 sizes = 324 cells.
    await expect(generateFixtures(plan)).rejects.toThrow(FixtureLimitError);
    const estimate = estimatePlan(plan);
    expect(estimate.cellCount).toBe(324);
    expect(estimate.overFileCount).toBe(true);
  });

  it('holds EICAR back until the opt-in is set', async () => {
    const plan = basePlan({ templates: ['eicar'], marker: 'none' });
    const held = await generateFixtures(plan);
    expect(held.fixtures).toHaveLength(0);
    expect(held.skipped[0].reason).toMatch(/opt-in/);

    const released = await generateFixtures({ ...plan, eicarOptIn: true });
    expect(released.fixtures).toHaveLength(1);
    expect(released.fixtures[0].optIn).toBe('eicar');
    expect(released.fixtures[0].warnings.join(' ')).toMatch(/quarantine/);
  });

  it('records skipped cells instead of failing the run', async () => {
    const plan = basePlan({
      extensions: ['.png'],
      sizes: [{ kind: 'exact', bytes: 10 }, { kind: 'natural' }],
      sizeMode: 'pad',
    });
    const run = await generateFixtures(plan);
    expect(run.fixtures).toHaveLength(1);
    expect(run.skipped).toHaveLength(1);
    expect(run.skipped[0].reason).toMatch(/cannot shrink/);
  });

  it('estimates exactly what an all-feasible run will produce', async () => {
    const plan = basePlan({
      extensions: ['.png', '.jpg'],
      sizes: [{ kind: 'natural' }, { kind: 'exact', bytes: 4096 }],
      sizeMode: 'pad',
    });
    const estimate = estimatePlan(plan);
    const run = await generateFixtures(plan);
    expect(run.skipped).toHaveLength(0);
    expect(run.totalBytes).toBe(estimate.estimatedBytes);
    expect(run.fixtures).toHaveLength(estimate.cellCount);
  });
});

function planCellCountSafe(plan: FixturePlan): number {
  return expandPlan(plan).length;
}

/* -------------------------- manifest and bundle ------------------------- */

describe('manifest and bundle', () => {
  it('exports JSON and CSV rows for every fixture', async () => {
    const plan = basePlan({
      extensions: ['.png', '.php'],
      mimes: ['natural', 'text/html'],
    });
    const run = await generateFixtures(plan);
    const manifest = buildManifest(run, plan, '2026-01-01T00:00:00.000Z');

    expect(manifest.schema).toBe('zeroupload.fixture-manifest/v1');
    expect(manifest.generatedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(manifest.acknowledgement).toBe('authorized-testing/v1');
    expect(manifest.fixtures).toHaveLength(run.fixtures.length);
    expect(manifest.plan.templates).toEqual(['png']);

    const parsed = JSON.parse(manifestToJson(manifest));
    expect(parsed.fixtures[0].sha256).toBe(run.fixtures[0].sha256);

    const csv = manifestToCsv(manifest);
    const lines = csv.trimEnd().split('\r\n');
    expect(lines[0].startsWith('id,fileName,')).toBe(true);
    expect(lines).toHaveLength(run.fixtures.length + 1);
    // Objectives contain commas, so at least one field must be quoted.
    expect(csv).toContain('"');
  });

  it('keeps the intended name and disambiguates only the bundle', async () => {
    const plan = basePlan({
      extensions: ['.png'],
      mimes: ['natural', 'application/octet-stream'],
    });
    const run = await generateFixtures(plan);
    // Same file name, two declared MIMEs.
    expect(run.fixtures[0].fileName).toBe(run.fixtures[1].fileName);
    const names = bundleNamesFor(run.fixtures);
    expect(names[0]).toBe(run.fixtures[0].fileName);
    expect(names[1]).not.toBe(names[0]);
    expect(names[1]).toContain('(2)');

    const manifest = buildManifest(run, plan);
    expect(manifest.fixtures[1].bundleName).toBe(names[1]);
  });

  it('bundles fixtures with hostile names preserved byte-for-byte', async () => {
    const plan = basePlan({
      extensions: ['.png'],
      patterns: ['traversal'],
      sizes: [{ kind: 'natural' }],
    });
    const run = await generateFixtures(plan);
    const bundle = bundleFixtures(run.fixtures);
    const entries = Object.keys(unzipSync(bundle));
    expect(entries).toContain('../../canary.png');
    expect(entries).toContain('..\\..\\canary.png');
  });

  it('bundles a mixed run and round-trips every byte', async () => {
    const plan = basePlan({
      templates: ['png', 'txt', 'zip'],
      extensions: ['.dat'],
      sizes: [{ kind: 'natural' }, { kind: 'exact', bytes: 2048 }],
    });
    const run = await generateFixtures(plan);
    const bundle = bundleFixtures(run.fixtures);
    const entries = unzipSync(bundle);
    const names = bundleNamesFor(run.fixtures);
    expect(Object.keys(entries)).toHaveLength(run.fixtures.length);
    run.fixtures.forEach((fixture, index) => {
      expect([...entries[names[index]]]).toEqual([...fixture.bytes]);
    });
  });
});

describe('locality', () => {
  it('generates with fetch disabled and XMLHttpRequest absent', async () => {
    // Plan §3: the engine never performs network I/O. Fetch is stubbed to
    // fail loudly if anything reaches for it; Node has no XMLHttpRequest at
    // all, so "absent" is asserted rather than assumed — and any reference
    // to it inside the engine would throw a ReferenceError here.
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (() => {
      fetchCalls += 1;
      throw new Error('network access attempted');
    }) as typeof globalThis.fetch;

    try {
      expect(typeof XMLHttpRequest).toBe('undefined');
      const plan = basePlan({
        templates: ['png', 'zip', 'html'],
        sizes: [{ kind: 'natural' }],
      });
      const run = await generateFixtures(plan);
      expect(run.fixtures).toHaveLength(3);
      expect(run.fixtures.every((fixture) => fixture.size > 0)).toBe(true);
      expect(fetchCalls).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
