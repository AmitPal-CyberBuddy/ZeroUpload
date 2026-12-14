/**
 * Image templates, built byte by byte.
 *
 * No canvas, no browser APIs: PNG and BMP are assembled from their specs,
 * JPEG is encoded by `jpeg-js` (pure JS, round-trip verified in tests), GIF
 * is a known-good 1x1 constant plus an optional comment block, TIFF is a
 * hand-laid-out IFD, SVG is text. Deterministic output is a feature: the same
 * plan always yields the same SHA-256, so manifests are comparable across runs.
 */

import { encode as encodeJpeg } from 'jpeg-js';
import { zlibSync } from 'fflate';
import type { MarkerMode } from '../types';

/** Canaries are embedded only where the format has a channel for text. */
export function imageSupportsCanary(
  template: 'png' | 'jpeg' | 'gif' | 'bmp' | 'tiff' | 'svg',
): boolean {
  return template !== 'bmp';
}

/* --------------------------------- CRC32 --------------------------------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function u32be(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, false);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/* ---------------------------------- PNG ---------------------------------- */

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new TextEncoder().encode(type);
  const body = concat([typeBytes, data]);
  return concat([u32be(data.length), body, u32be(crc32(body))]);
}

/**
 * A small solid-colour RGBA PNG with an optional `tEXt` canary.
 * 8-bit truecolour with alpha (colour type 6), one IDAT, no interlacing.
 */
export function buildPng(canary?: string, width = 16, height = 16): Uint8Array {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width, false);
  view.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  // Raw scanlines: filter byte 0 then RGBA pixels, a soft mint like the brand.
  const stride = 1 + width * 4;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const px = row + 1 + x * 4;
      raw[px] = 0x1e;
      raw[px + 1] = 0xb4;
      raw[px + 2] = 0x78;
      raw[px + 3] = 0xff;
    }
  }

  const parts: Uint8Array[] = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
  ];
  if (canary) {
    const keyword = new TextEncoder().encode('Comment');
    parts.push(
      pngChunk('tEXt', concat([keyword, new Uint8Array([0]), new TextEncoder().encode(canary)])),
    );
  }
  parts.push(pngChunk('IDAT', zlibSync(raw, { level: 6 })));
  parts.push(pngChunk('IEND', new Uint8Array(0)));
  return concat(parts);
}

/* --------------------------------- JPEG ---------------------------------- */

/** Solid-colour baseline JPEG via jpeg-js; canary becomes a COM marker. */
export function buildJpeg(canary?: string, width = 16, height = 16): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = 0x1e;
    data[i * 4 + 1] = 0xb4;
    data[i * 4 + 2] = 0x78;
    data[i * 4 + 3] = 0xff;
  }
  const result = encodeJpeg({ data, width, height, comments: canary ? [canary] : undefined }, 85);
  return new Uint8Array(result.data);
}

/* ---------------------------------- GIF ---------------------------------- */

/**
 * A known-good 1x1 transparent GIF89a, decoded from base64 so the source
 * stays reviewable ASCII. Structural expectations (magic, trailer) are
 * asserted in tests.
 */
const GIF_1PX_BASE64 = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** GIF with an optional comment extension inserted before the trailer. */
export function buildGif(canary?: string): Uint8Array {
  const base = fromBase64(GIF_1PX_BASE64);
  if (!canary) return base;

  const text = new TextEncoder().encode(canary);
  const comment = concat([new Uint8Array([0x21, 0xfe]), subBlocks(text), new Uint8Array([0x00])]);
  // The last byte of a GIF is the trailer (0x3B); the comment precedes it.
  const out = new Uint8Array(base.length + comment.length);
  out.set(base.subarray(0, base.length - 1), 0);
  out.set(comment, base.length - 1);
  out[base.length - 1 + comment.length] = 0x3b;
  return out;
}

/** GIF data sub-blocks: chunks of at most 255 bytes, each length-prefixed. */
function subBlocks(data: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [];
  if (data.length === 0) return new Uint8Array([0x00]);
  for (let offset = 0; offset < data.length; offset += 255) {
    const slice = data.subarray(offset, offset + 255);
    chunks.push(concat([new Uint8Array([slice.length]), slice]));
  }
  return concat(chunks);
}

/* ---------------------------------- BMP ---------------------------------- */

/** 24-bit bottom-up BMP. Returns bytes; `bmpPatchFileSize` supports exact sizing. */
export function buildBmp(width = 16, height = 16): Uint8Array {
  const stride = Math.floor((width * 3 + 3) / 4) * 4;
  const pixelBytes = stride * height;
  const offsetBits = 54;
  const total = offsetBits + pixelBytes;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);

  out[0] = 0x42; // B
  out[1] = 0x4d; // M
  view.setUint32(2, total, true); // bfSize
  view.setUint32(10, offsetBits, true); // bfOffBits
  view.setUint32(14, 40, true); // biSize
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true); // planes
  view.setUint16(28, 24, true); // bpp
  view.setUint32(34, pixelBytes, true); // biSizeImage
  view.setInt32(38, 2835, true); // 72 dpi
  view.setInt32(42, 2835, true);

  for (let y = 0; y < height; y += 1) {
    const row = offsetBits + y * stride;
    for (let x = 0; x < width; x += 1) {
      const px = row + x * 3;
      out[px] = 0x78; // B
      out[px + 1] = 0xb4; // G
      out[px + 2] = 0x1e; // R
    }
  }
  return out;
}

/** Rewrites the BMP file-size field so an exact-size pad stays internally consistent. */
export function bmpPatchFileSize(bytes: Uint8Array, size: number): void {
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(2, size, true);
}

/* --------------------------------- TIFF ---------------------------------- */

/**
 * Classic little-endian TIFF: one uncompressed RGB strip, optional
 * ImageDescription (tag 270) carrying the canary. Tags are written in the
 * ascending order the spec requires.
 */
export function buildTiff(canary?: string, width = 16, height = 16): Uint8Array {
  const tags: Array<{ tag: number; type: number; count: number; value: number; extra?: Uint8Array }> = [
    { tag: 256, type: 4, count: 1, value: width },
    { tag: 257, type: 4, count: 1, value: height },
    { tag: 258, type: 3, count: 3, value: 0, extra: new Uint8Array([8, 0, 8, 0, 8, 0]) },
    { tag: 259, type: 3, count: 1, value: 1 },
    { tag: 262, type: 3, count: 1, value: 2 },
  ];
  if (canary) {
    const text = new TextEncoder().encode(`${canary}\0`);
    tags.push({ tag: 270, type: 2, count: text.length, value: 0, extra: text });
  }
  const pixelCount = width * height * 3;
  tags.push(
    { tag: 273, type: 4, count: 1, value: 0 }, // StripOffsets, patched below
    { tag: 277, type: 3, count: 1, value: 3 },
    { tag: 278, type: 4, count: 1, value: height },
    { tag: 279, type: 4, count: 1, value: pixelCount },
    { tag: 282, type: 5, count: 1, value: 0, extra: new Uint8Array([72, 0, 0, 0, 1, 0, 0, 0]) },
    { tag: 283, type: 5, count: 1, value: 0, extra: new Uint8Array([72, 0, 0, 0, 1, 0, 0, 0]) },
    { tag: 296, type: 3, count: 1, value: 2 },
  );

  const ifdOffset = 8;
  const ifdSize = 2 + tags.length * 12 + 4;
  let extraOffset = ifdOffset + ifdSize;

  // Assign offsets to payloads that do not fit inline (more than 4 bytes).
  const payloads = new Map<number, number>();
  for (const tag of tags) {
    if (tag.extra && tag.extra.length > 4) {
      payloads.set(tag.tag, extraOffset);
      extraOffset += tag.extra.length;
      if (extraOffset % 2 === 1) extraOffset += 1; // keep word alignment
    }
  }
  const stripOffset = extraOffset;

  const out = new Uint8Array(stripOffset + pixelCount);
  const view = new DataView(out.buffer);
  out[0] = 0x49; // I
  out[1] = 0x49; // I
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffset, true);
  view.setUint16(ifdOffset, tags.length, true);

  let entryOffset = ifdOffset + 2;
  for (const tag of tags) {
    view.setUint16(entryOffset, tag.tag, true);
    view.setUint16(entryOffset + 2, tag.type, true);
    view.setUint32(entryOffset + 4, tag.count, true);
    const inline = tag.extra && tag.extra.length <= 4;
    if (tag.tag === 273) {
      view.setUint32(entryOffset + 8, stripOffset, true);
    } else if (inline && tag.extra) {
      out.set(tag.extra, entryOffset + 8);
    } else if (tag.extra) {
      view.setUint32(entryOffset + 8, payloads.get(tag.tag)!, true);
    } else {
      view.setUint32(entryOffset + 8, tag.value, true);
    }
    entryOffset += 12;
  }
  view.setUint32(entryOffset, 0, true); // no next IFD

  // Payload area.
  for (const tag of tags) {
    if (tag.extra && tag.extra.length > 4) {
      const at = payloads.get(tag.tag)!;
      out.set(tag.extra, at);
    }
  }

  // Solid mint pixels, top-down row order.
  for (let i = 0; i < width * height; i += 1) {
    const px = stripOffset + i * 3;
    out[px] = 0x1e;
    out[px + 1] = 0xb4;
    out[px + 2] = 0x78;
  }
  return out;
}

/* ---------------------------------- SVG ---------------------------------- */

export function buildSvg(canary: string | undefined, marker: MarkerMode): Uint8Array {
  const active =
    marker === 'active'
      ? `<script type="text/javascript">\n  /* ZeroUpload inert marker - diagnostics only. */\n  window.__ZEROUPLOAD_CANARY = '${canary ?? ''}';\n</script>\n`
      : '';
  const label = canary && marker !== 'active' ? `<text x="8" y="30" font-size="10">${canary}</text>` : '';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60" viewBox="0 0 120 60">\n` +
    `<rect width="120" height="60" fill="#1eb478"/>\n` +
    `${label}${active}</svg>\n`;
  return new TextEncoder().encode(svg);
}
