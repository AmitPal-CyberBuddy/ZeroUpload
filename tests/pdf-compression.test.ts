import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFArray, PDFDocument, PDFName, PDFNumber, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib';
import {
  MAX_COMPRESSED_IMAGE_PIXELS,
  assertCompressionOptions,
  compressionDimensions,
  findCompressibleImages,
} from '../src/lib/pdf/compressImages';
import { runOperation } from '../src/lib/pdf/ops';
import { blobOf, unreadableBlob } from './helpers';

const JPEG = Uint8Array.from(
  Buffer.from(
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQ' +
      'ERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQU' +
      'FBQUFBQUFBQUFBQUFBT/wAARCAAIAAgDAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAABP/EABcQAAMBAAAAAAAAAAAA' +
      'AAAAAAAYZKL/xAAUAQEAAAAAAAAAAAAAAAAAAAAG/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AAm8OR6FP' +
      '/9k=',
    'base64',
  ),
);

async function imagePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const image = await doc.embedJpg(JPEG);
  doc.addPage([300, 300]).drawImage(image, { x: 20, y: 20, width: 200, height: 200 });
  return doc.save();
}

async function textPdf(pages = 2): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let index = 0; index < pages; index += 1) {
    doc.addPage([300, 400]).drawText(`Page ${index + 1}`, { x: 20, y: 20 });
  }
  return doc.save();
}

const source = (bytes: Uint8Array) => ({ name: 'sample.pdf', blob: blobOf(bytes, 'application/pdf') });

function mockCodec(replacementBytes: number) {
  vi.stubGlobal('createImageBitmap', async () => ({ width: 8, height: 8, close() {} }));
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      width: number;
      height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
      }
      getContext() {
        return { fillStyle: '', fillRect() {}, drawImage() {} };
      }
      async convertToBlob() {
        return new Blob([new Uint8Array(replacementBytes)], { type: 'image/jpeg' });
      }
    },
  );
}

beforeEach(() => vi.stubGlobal('createImageBitmap', undefined));
afterEach(() => vi.unstubAllGlobals());

describe('PDF compression planning', () => {
  it('fits proportionally without upscaling', () => {
    expect(compressionDimensions(4000, 3000, 1800)).toEqual({ width: 1800, height: 1350 });
    expect(compressionDimensions(800, 600, 1800)).toEqual({ width: 800, height: 600 });
    expect(compressionDimensions(1, 4000, 1800)).toEqual({ width: 1, height: 1800 });
  });

  it('rejects settings outside the supported range', () => {
    expect(() => assertCompressionOptions({ quality: 0.72, maxDimension: 1800 })).not.toThrow();
    expect(() => assertCompressionOptions({ quality: 0.2, maxDimension: 1800 })).toThrow(/quality/);
    expect(() => assertCompressionOptions({ quality: 0.72, maxDimension: 4000 })).toThrow(/dimension/);
  });

  it('finds a standard JPEG image and enforces the per-image pixel guard', async () => {
    const doc = await PDFDocument.load(await imagePdf());
    const images = findCompressibleImages(doc);
    expect(images).toHaveLength(1);
    expect(images[0]).toMatchObject({ width: 8, height: 8, encoding: 'jpeg' });
    expect(MAX_COMPRESSED_IMAGE_PIXELS).toBe(40_000_000);
  });

  it('ignores image streams with invalid dimensions or bit depth', async () => {
    const doc = await PDFDocument.load(await imagePdf());
    const image = findCompressibleImages(doc)[0];
    image.stream.dict.set(PDFName.of('Width'), PDFNumber.of(0));
    expect(findCompressibleImages(doc)).toEqual([]);
    image.stream.dict.set(PDFName.of('Width'), PDFNumber.of(8.5));
    expect(findCompressibleImages(doc)).toEqual([]);
    image.stream.dict.set(PDFName.of('Width'), PDFNumber.of(8));
    image.stream.dict.set(PDFName.of('Height'), PDFNumber.of(-8));
    expect(findCompressibleImages(doc)).toEqual([]);
    image.stream.dict.set(PDFName.of('Height'), PDFNumber.of(8));
    image.stream.dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(1));
    expect(findCompressibleImages(doc)).toEqual([]);
  });

  it('does not treat predictor-encoded Flate data as raw samples', async () => {
    const doc = await PDFDocument.load(await imagePdf());
    const image = findCompressibleImages(doc)[0];
    image.stream.dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
    image.stream.dict.set(PDFName.of('DecodeParms'), doc.context.obj({
      Predictor: 12,
      Colors: 3,
      BitsPerComponent: 8,
      Columns: image.width,
    }));
    expect(findCompressibleImages(doc)).toEqual([]);
  });
});

describe('PDF compression operation', () => {
  it('validates options before reading the file', async () => {
    const input = unreadableBlob(1024);
    await expect(
      runOperation({
        kind: 'compress',
        source: { name: 'sample.pdf', blob: input },
        options: { quality: 2, maxDimension: 1800 },
      }),
    ).rejects.toMatchObject({ code: 'invalid-input' });
    expect(input.reads).toBe(0);
  });

  it('rewrites a text-only PDF without needing browser image APIs', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
    vi.stubGlobal('OffscreenCanvas', undefined);
    const outcome = await runOperation({
      kind: 'compress',
      source: source(await textPdf()),
      options: { quality: 0.72, maxDimension: 1800 },
    });
    expect(outcome.pageCount).toBe(2);
    expect(outcome.compression).toEqual({ imagesCompressed: 0, imagesSkipped: 0, imageBytesSaved: 0 });
    expect((await PDFDocument.load(outcome.documents[0])).getPageCount()).toBe(2);
  });

  it('reports an unsupported browser instead of silently doing nothing', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
    vi.stubGlobal('OffscreenCanvas', undefined);
    await expect(
      runOperation({
        kind: 'compress',
        source: source(await imagePdf()),
        options: { quality: 0.72, maxDimension: 1800 },
      }),
    ).rejects.toMatchObject({ code: 'unsupported-browser' });
  });

  it('replaces a JPEG stream only when the mock encoder produces fewer bytes', async () => {
    mockCodec(64);
    const outcome = await runOperation({
      kind: 'compress',
      source: source(await imagePdf()),
      options: { quality: 0.72, maxDimension: 1800 },
    });
    expect(outcome.compression).toMatchObject({ imagesCompressed: 1, imagesSkipped: 0 });
    expect(outcome.compression!.imageBytesSaved).toBeGreaterThan(0);

    const output = await PDFDocument.load(outcome.documents[0]);
    const image = [...output.context.enumerateIndirectObjects()]
      .map(([, object]) => object)
      .find((object): object is PDFRawStream => {
        if (!(object instanceof PDFRawStream)) return false;
        const subtype = object.dict.get(PDFName.of('Subtype'));
        return subtype instanceof PDFName && subtype.decodeText() === 'Image';
      });
    expect(image).toBeDefined();
    expect(image!.getContentsSize()).toBe(64);
    const filter = image!.dict.get(PDFName.of('Filter'));
    expect(filter instanceof PDFName && filter.decodeText()).toBe('DCTDecode');
  });

  it('keeps the original stream when a replacement would be larger', async () => {
    mockCodec(100_000);
    const outcome = await runOperation({
      kind: 'compress',
      source: source(await imagePdf()),
      options: { quality: 0.72, maxDimension: 1800 },
    });
    expect(outcome.compression).toEqual({ imagesCompressed: 0, imagesSkipped: 1, imageBytesSaved: 0 });
  });

  it('skips transparent and predictor-encoded images instead of changing their appearance', async () => {
    const transparentDoc = await PDFDocument.load(await imagePdf());
    const image = findCompressibleImages(transparentDoc)[0];
    image.stream.dict.set(PDFName.of('SMask'), PDFNumber.of(99));
    expect(findCompressibleImages(transparentDoc)).toEqual([]);

    image.stream.dict.delete(PDFName.of('SMask'));
    image.stream.dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
    image.stream.dict.set(PDFName.of('DecodeParms'), transparentDoc.context.obj({
      Predictor: 15,
      Colors: 3,
      BitsPerComponent: 8,
      Columns: image.width,
    }));
    expect(findCompressibleImages(transparentDoc)).toEqual([]);
  });

  it('keeps the original stream when the replacement has the same byte size', async () => {
    mockCodec(findCompressibleImages(await PDFDocument.load(await imagePdf()))[0].stream.getContentsSize());
    const outcome = await runOperation({
      kind: 'compress',
      source: source(await imagePdf()),
      options: { quality: 0.72, maxDimension: 1800 },
    });
    expect(outcome.compression).toEqual({ imagesCompressed: 0, imagesSkipped: 1, imageBytesSaved: 0 });
  });

  it('reports a browser that cannot encode JPEG instead of claiming the image was unchanged', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 8, height: 8, close() {} }));
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        constructor() {}
        getContext() {
          return { fillStyle: '', fillRect() {}, drawImage() {} };
        }
        async convertToBlob() {
          return new Blob([new Uint8Array(1)], { type: 'image/png' });
        }
      },
    );
    await expect(
      runOperation({
        kind: 'compress',
        source: source(await imagePdf()),
        options: { quality: 0.72, maxDimension: 1800 },
      }),
    ).rejects.toMatchObject({ code: 'unsupported-browser' });
  });

  it('treats a browser without OffscreenCanvas JPEG support as unsupported', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 8, height: 8, close() {} }));
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        constructor() {}
        getContext() {
          return { fillStyle: '', fillRect() {}, drawImage() {} };
        }
      },
    );
    await expect(
      runOperation({
        kind: 'compress',
        source: source(await imagePdf()),
        options: { quality: 0.72, maxDimension: 1800 },
      }),
    ).rejects.toMatchObject({ code: 'unsupported-browser' });
  });

  it('enforces the 300-page compression budget', async () => {
    await expect(
      runOperation({
        kind: 'compress',
        source: source(await textPdf(301)),
        options: { quality: 0.72, maxDimension: 1800 },
      }),
    ).rejects.toMatchObject({ code: 'limit-exceeded' });
  });

  it('does not rasterize a page when there is no image stream to replace', async () => {
    vi.stubGlobal('OffscreenCanvas', class {
      constructor() { throw new Error('A text-only PDF must never need a canvas'); }
    });
    const outcome = await runOperation({
      kind: 'compress',
      source: source(await textPdf(1)),
      options: { quality: 0.72, maxDimension: 1800 },
    });
    const output = await PDFDocument.load(outcome.documents[0]);
    expect(output.getPageCount()).toBe(1);
    expect([...output.context.enumerateIndirectObjects()].some(([, object]) =>
      object instanceof PDFRawStream &&
      object.dict.get(PDFName.of('Subtype')) instanceof PDFName &&
      (object.dict.get(PDFName.of('Subtype')) as PDFName).decodeText() === 'Image',
    )).toBe(false);
    const content = output.getPage(0).node.Contents();
    const contentStreams = content instanceof PDFArray
      ? Array.from({ length: content.size() }, (_, index) => content.lookup(index))
      : [content];
    expect(contentStreams).toHaveLength(1);
    const raw = output.context.lookup(contentStreams[0]);
    expect(raw).toBeInstanceOf(PDFRawStream);
    const text = new TextDecoder().decode(decodePDFRawStream(raw as PDFRawStream).decode());
    // pdf-lib hex-encodes the built-in font string; the text operator remains.
    expect(text).toContain('506167652031');
    expect(text).toContain('Tj');
  });

  it('checks for cancellation before attempting a slow image re-encode', async () => {
    const createBitmap = vi.fn(async () => ({ width: 8, height: 8, close() {} }));
    vi.stubGlobal('createImageBitmap', createBitmap);
    const doc = await PDFDocument.load(await imagePdf());
    doc.context.register(findCompressibleImages(doc)[0].stream);
    const input = source(await doc.save());
    await expect(
      runOperation(
        { kind: 'compress', source: input, options: { quality: 0.72, maxDimension: 1800 } },
        { isCancelled: () => true },
      ),
    ).rejects.toMatchObject({ code: 'cancelled' });
    expect(createBitmap).not.toHaveBeenCalled();
  });

  it('stops before touching later images when cancellation is requested', async () => {
    mockCodec(64);
    let cancelled = false;
    const outcome = await runOperation(
      {
        kind: 'compress',
        source: source(await imagePdf()),
        options: { quality: 0.72, maxDimension: 1800 },
      },
      { isCancelled: () => cancelled },
    );
    expect(outcome.compression?.imagesCompressed).toBe(1);

    cancelled = true;
    await expect(runOperation(
      {
        kind: 'compress',
        source: source(await imagePdf()),
        options: { quality: 0.72, maxDimension: 1800 },
      },
      { isCancelled: () => cancelled },
    )).rejects.toMatchObject({ code: 'cancelled' });
  });
});
