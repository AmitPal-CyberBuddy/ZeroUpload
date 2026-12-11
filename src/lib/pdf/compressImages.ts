import {
  PDFName,
  PDFNumber,
  PDFRawStream,
  decodePDFRawStream,
  type PDFDocument,
} from '@cantoo/pdf-lib';
import { ToolError } from '../files/errors';
import type { PdfCompressionOptions, PdfCompressionStats } from './protocol';

/** One decoded image at a time keeps peak memory bounded on long scans. */
export const MAX_COMPRESSED_IMAGE_PIXELS = 40_000_000;

export interface CompressibleImage {
  stream: PDFRawStream;
  width: number;
  height: number;
  encoding: 'jpeg' | 'raw';
}

export interface RecompressedImage {
  bytes: Uint8Array;
  width: number;
  height: number;
}

export function assertCompressionOptions(options: PdfCompressionOptions): void {
  if (!Number.isFinite(options.quality) || options.quality < 0.3 || options.quality > 0.9) {
    throw new ToolError('invalid-input', 'PDF image quality must be between 30 and 90.');
  }
  if (
    !Number.isInteger(options.maxDimension) ||
    options.maxDimension < 600 ||
    options.maxDimension > 3000
  ) {
    throw new ToolError('invalid-input', 'Maximum image dimension must be between 600 and 3000 pixels.');
  }
}

/** Proportionally fits an image inside the pixel budget without upscaling it. */
export function compressionDimensions(
  width: number,
  height: number,
  maxDimension: number,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  const scale = longest > maxDimension ? maxDimension / longest : 1;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function named(dict: PDFRawStream['dict'], key: string): PDFName | undefined {
  const value = dict.get(PDFName.of(key));
  return value instanceof PDFName ? value : undefined;
}

/**
 * Finds image XObjects this browser can safely rewrite.
 *
 * Text, vectors and page content streams are never touched. Transparency and
 * unusual colour spaces are skipped rather than flattened incorrectly; their
 * original streams remain in the output.
 */
export function findCompressibleImages(doc: PDFDocument): CompressibleImage[] {
  const images: CompressibleImage[] = [];
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    const dict = object.dict;
    if (named(dict, 'Subtype')?.decodeText() !== 'Image') continue;
    if (dict.has(PDFName.of('ImageMask'))) continue;
    if (dict.has(PDFName.of('SMask')) || dict.has(PDFName.of('Mask'))) continue;
    if (dict.has(PDFName.of('Decode'))) continue;
    const width = dict.lookupMaybe(PDFName.of('Width'), PDFNumber)?.asNumber();
    const height = dict.lookupMaybe(PDFName.of('Height'), PDFNumber)?.asNumber();
    const bits = dict.lookupMaybe(PDFName.of('BitsPerComponent'), PDFNumber)?.asNumber() ?? 8;
    if (
      !width ||
      !height ||
      width <= 0 ||
      height <= 0 ||
      bits !== 8 ||
      !Number.isInteger(width) ||
      !Number.isInteger(height)
    ) {
      continue;
    }
    if (width * height > MAX_COMPRESSED_IMAGE_PIXELS) continue;

    const colorSpace = named(dict, 'ColorSpace')?.decodeText();
    if (colorSpace !== 'DeviceRGB' && colorSpace !== 'DeviceGray') continue;

    const filter = dict.get(PDFName.of('Filter'));
    let encoding: CompressibleImage['encoding'];
    if (filter === undefined) {
      encoding = 'raw';
    } else if (filter instanceof PDFName && filter.decodeText() === 'DCTDecode') {
      // DCT colour-transform parameters would no longer describe the new JPEG.
      if (dict.has(PDFName.of('DecodeParms'))) continue;
      encoding = 'jpeg';
    } else if (filter instanceof PDFName && filter.decodeText() === 'FlateDecode') {
      // Decode parameters can specify PNG predictors. The raw samples would no
      // longer match the declared dimensions unless the predictor is undone.
      if (dict.has(PDFName.of('DecodeParms'))) continue;
      encoding = 'raw';
    } else {
      continue;
    }

    images.push({ stream: object, width, height, encoding });
  }
  return images;
}

async function decodeSource(image: CompressibleImage): Promise<ImageBitmap> {
  if (image.encoding === 'jpeg') {
    const blob = new Blob([image.stream.getContents() as BlobPart], { type: 'image/jpeg' });
    return createImageBitmap(blob, { imageOrientation: 'none' });
  }

  const pixels = decodePDFRawStream(image.stream).decode();
  const expected =
    image.width *
    image.height *
    (named(image.stream.dict, 'ColorSpace')?.decodeText() === 'DeviceGray' ? 1 : 3);
  if (pixels.length < expected) throw new Error('Incomplete image stream');
  const data = new ImageData(
    new Uint8ClampedArray(pixels.buffer as ArrayBuffer, pixels.byteOffset, expected),
    image.width,
    image.height,
  );
  return createImageBitmap(data);
}

/**
 * Re-encodes one image. A replacement is used only when it is genuinely smaller;
 * otherwise the original stream is left alone.
 */
async function recompressImage(
  image: CompressibleImage,
  options: PdfCompressionOptions,
): Promise<RecompressedImage | null> {
  if (
    typeof createImageBitmap !== 'function' ||
    typeof OffscreenCanvas !== 'function' ||
    typeof OffscreenCanvas.prototype.convertToBlob !== 'function' ||
    (image.encoding === 'raw' && typeof ImageData !== 'function')
  ) {
    throw new ToolError(
      'unsupported-browser',
      'This browser cannot re-encode PDF images.',
      'Try a current version of Chrome, Edge, Firefox or Safari.',
    );
  }

  let source: ImageBitmap | null = null;
  let canvas: OffscreenCanvas | null = null;
  try {
    source = await decodeSource(image);
    const size = compressionDimensions(image.width, image.height, options.maxDimension);
    canvas = new OffscreenCanvas(size.width, size.height);
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return null;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(source, 0, 0, size.width, size.height);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: options.quality });
    if (blob.type !== 'image/jpeg') {
      throw new ToolError(
        'unsupported-browser',
        'This browser cannot encode PDF images as JPEG.',
        'Try a current version of Chrome, Edge, Firefox or Safari.',
      );
    }
    if (blob.size === 0 || blob.size >= image.stream.getContentsSize()) return null;
    return { bytes: new Uint8Array(await blob.arrayBuffer()), ...size };
  } catch (error) {
    // Codec support failures must be visible. A single corrupt or unusual image
    // can still be skipped without making an otherwise readable PDF fail.
    if (error instanceof ToolError) throw error;
    return null;
  } finally {
    source?.close();
    if (canvas) {
      canvas.width = 1;
      canvas.height = 1;
    }
  }
}

export interface CompressionContext {
  onProgress?: (ratio: number) => void;
  isCancelled?: () => boolean;
}

function assertActive(context: CompressionContext): void {
  if (context.isCancelled?.()) {
    throw new ToolError('cancelled', 'Processing was cancelled.', 'Nothing was downloaded.');
  }
}

/** Rewrites supported image XObjects and reports the measured stream savings. */
export async function compressDocumentImages(
  doc: PDFDocument,
  options: PdfCompressionOptions,
  context: CompressionContext = {},
): Promise<PdfCompressionStats> {
  assertCompressionOptions(options);
  const images = findCompressibleImages(doc);
  const stats: PdfCompressionStats = { imagesCompressed: 0, imagesSkipped: 0, imageBytesSaved: 0 };

  for (let index = 0; index < images.length; index += 1) {
    assertActive(context);
    const image = images[index];
    const replacement = await recompressImage(image, options);
    assertActive(context);
    if (!replacement) {
      stats.imagesSkipped += 1;
    } else {
      const originalSize = image.stream.getContentsSize();
      image.stream.updateContents(replacement.bytes);
      image.stream.dict.set(PDFName.of('Width'), PDFNumber.of(replacement.width));
      image.stream.dict.set(PDFName.of('Height'), PDFNumber.of(replacement.height));
      image.stream.dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
      image.stream.dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
      image.stream.dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
      image.stream.dict.delete(PDFName.of('DecodeParms'));
      stats.imagesCompressed += 1;
      stats.imageBytesSaved += Math.max(0, originalSize - replacement.bytes.length);
    }
    context.onProgress?.(((index + 1) / images.length) * 0.9);
  }

  if (images.length === 0) context.onProgress?.(0.9);
  return stats;
}
