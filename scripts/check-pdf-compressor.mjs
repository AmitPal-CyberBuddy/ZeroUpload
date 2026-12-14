#!/usr/bin/env node
// Opt-in browser regression: run a built app (npm run preview), set BASE_URL and BROWSER_PATH.
// The fixture uses ImageMagick's `convert`; set IMAGEMAGICK_PATH to override it.
import { chromium } from 'playwright-core';
import { PDFArray, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const base = process.env.BASE_URL || 'http://localhost:4173';
const convertBinary = process.env.IMAGEMAGICK_PATH || 'convert';
const jpegQuality = Number(process.env.PDF_FIXTURE_QUALITY || 95);
if (!Number.isInteger(jpegQuality) || jpegQuality < 1 || jpegQuality > 100) {
  throw new Error('PDF_FIXTURE_QUALITY must be an integer between 1 and 100');
}
const browserArgs = [
  '--no-sandbox',
  '--disable-dev-shm-usage',
  ...(process.env.BROWSER_ARGS || '').split(',').filter(Boolean),
];
const scratch = await mkdtemp(join(tmpdir(), 'zeroupload-pdf-compress-'));
let browser;

async function downloadBytes(page, button) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    button.click(),
  ]);
  const path = await download.path();
  try {
    return { name: download.suggestedFilename(), bytes: await readFile(path) };
  } finally {
    await download.delete();
  }
}

function imageStreams(doc) {
  return [...doc.context.enumerateIndirectObjects()]
    .map(([, object]) => object)
    .filter((object) => {
      if (!(object instanceof PDFRawStream)) return false;
      const subtype = object.dict.get(PDFName.of('Subtype'));
      return subtype instanceof PDFName && subtype.decodeText() === 'Image';
    });
}

try {
  browser = await chromium.launch({
    executablePath: process.env.BROWSER_PATH || undefined,
    args: browserArgs,
  });
  // ImageMagick only creates the fixture; the app under test uses its own codecs.
  const jpg = join(scratch, 'noise.jpg');
  execFileSync(convertBinary, ['-size', '1800x1200', 'xc:white', '-fill', 'white', '-draw', 'roundrectangle 0,0 1799,1199 40,40', '-attenuate', '0.2', '+noise', 'Gaussian', '-quality', String(jpegQuality), jpg]);
  const jpeg = await readFile(jpg);
  const source = await PDFDocument.create();
  const page = source.addPage([600, 400]);
  const image = await source.embedJpg(jpeg);
  page.drawImage(image, { x: 20, y: 20, width: 560, height: 373 });
  page.drawText('Selectable text survives compression', { x: 20, y: 380, size: 12 });
  const bytes = Buffer.from(await source.save());
  assert.ok(jpeg.length > 100_000, 'Fixture must contain enough image data to show a real saving; set PDF_FIXTURE_QUALITY higher if ImageMagick produces a small fixture');

  for (const width of [320, 1366]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    const fileRequests = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('request', (request) => {
      if (request.method() !== 'GET' && request.method() !== 'HEAD') fileRequests.push(request.url());
    });

    await page.goto(`${base}/tools/pdf-compressor/`, { waitUntil: 'networkidle' });
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'image-heavy.pdf',
      mimeType: 'application/pdf',
      buffer: bytes,
    });
    await page.getByText('Text & vectors kept').waitFor();
    await page.getByRole('button', { name: 'Max savings', exact: true }).click();
    assert.equal(await page.getByLabel('Image quality', { exact: true }).inputValue(), '40');
    assert.equal(await page.getByLabel('Max image dimension', { exact: true }).inputValue(), '1000');

    await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
    const downloadButton = page.getByRole('button', { name: 'Download compressed PDF' });
    await downloadButton.waitFor({ timeout: 30_000 });
    const downloaded = await downloadBytes(page, downloadButton);
    assert.equal(downloaded.name, 'image-heavy-compressed.pdf');
    const output = await PDFDocument.load(downloaded.bytes);
    assert.equal(output.getPageCount(), 1);
    assert.ok(downloaded.bytes.length < bytes.length, 'Image-heavy fixture should shrink');
    const streams = imageStreams(output);
    assert.equal(streams.length, 1);
    const filter = streams[0].dict.get(PDFName.of('Filter'));
    assert.ok(filter instanceof PDFName && filter.decodeText() === 'DCTDecode');
    assert.equal(streams[0].dict.lookup(PDFName.of('Width')).asNumber(), 1000);
    assert.equal(streams[0].dict.lookup(PDFName.of('Height')).asNumber(), 667);
    const contentStream = output.getPage(0).node.Contents();
    const contents = contentStream instanceof PDFArray
      ? Array.from({ length: contentStream.size() }, (_, index) => contentStream.lookup(index))
      : [contentStream];
    const text = contents.map((stream) =>
      new TextDecoder().decode(decodePDFRawStream(stream).decode()),
    ).join('');
    assert.ok(text.includes('Tj'), 'Page content must retain PDF text-showing operators');
    const compare = await page.locator('.result').innerText();
    assert.match(compare, /Compressed · \d+(?:\.\d+)?% smaller/, 'The visible saving must come from the real output size');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);

    // A second selection must not publish a late result from the first run.
    await page.getByRole('button', { name: 'Process another', exact: true }).click();
    await page.locator('input[type="file"]').setInputFiles({
      name: 'second.pdf',
      mimeType: 'application/pdf',
      buffer: bytes,
    });
    await page.getByText('Text & vectors kept').waitFor();
    assert.equal(await page.locator('.result').count(), 0);
    assert.deepEqual(fileRequests, [], 'Compression must not send the file to a server');
    assert.deepEqual(errors, []);
    console.log(`PDF compressor: ${width}px image resize, text preservation, honest download, reset and no upload passed`);
    await context.close();
  }
} finally {
  await browser?.close();
  await rm(scratch, { recursive: true, force: true });
}
