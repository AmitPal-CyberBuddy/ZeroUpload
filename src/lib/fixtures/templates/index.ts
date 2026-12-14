/**
 * Template dispatcher: one entry point from a `TemplateId` to bytes.
 *
 * `markerApplied` is the honesty flag: true when the chosen marker actually
 * found a channel in the format. A canary request for BMP, which has no text
 * channel, comes back `false` so the manifest can say so instead of claiming
 * an embedding that did not happen.
 */

import type { ArchiveOptions, MarkerMode, TemplateId } from '../types';
import { CANARY } from '../markers';
import { TEMPLATE_MIME } from '../mimes';
import {
  buildBmp,
  buildGif,
  buildJpeg,
  buildPng,
  buildSvg,
  buildTiff,
} from './images';
import {
  buildCsv,
  buildDocx,
  buildHtml,
  buildJson,
  buildPdf,
  buildTxt,
  buildXlsx,
  buildXml,
} from './documents';
import { buildFixtureZip } from './archives';
import { buildAsp, buildCgi, buildEicar, buildJsp, buildPhp } from './scripts';

export interface BuildTemplateOptions {
  marker: MarkerMode;
  archive: ArchiveOptions;
}

export interface BuiltTemplate {
  bytes: Uint8Array;
  /** True when the marker found a real channel in this format. */
  markerApplied: boolean;
}

/**
 * Every template id, in catalogue order — what the UI's template chips are
 * generated from, so a new template is impossible to forget in the picker.
 */
export const TEMPLATE_IDS: TemplateId[] = Object.keys(TEMPLATE_MIME) as TemplateId[];

/** Formats with a genuine active-content diagnostic (inert by construction). */
export const ACTIVE_MARKER_TEMPLATES: readonly TemplateId[] = [
  'html',
  'svg',
  'pdf',
  'xml',
  'csv',
  'xlsx',
];

/** Formats with a channel for plain canary text (tEXt, COM, body, entries...). */
export const CANARY_TEMPLATES: readonly TemplateId[] = [
  'png',
  'jpeg',
  'gif',
  'tiff',
  'svg',
  'pdf',
  'txt',
  'csv',
  'html',
  'xml',
  'json',
  'docx',
  'xlsx',
  'zip',
  'php',
  'asp',
  'jsp',
  'cgi',
];

export function supportsActiveMarker(template: TemplateId): boolean {
  return ACTIVE_MARKER_TEMPLATES.includes(template);
}

export function supportsCanary(template: TemplateId): boolean {
  return CANARY_TEMPLATES.includes(template);
}

/**
 * Single source of truth for whether a marker found a channel. Used by
 * `buildTemplate` and by the natural-size cache path, so the two can never
 * disagree about the same cell.
 *
 *  - BMP has no text channel at all;
 *  - script-label templates and EICAR *are* marker content by definition;
 *  - every other format carries the canary whenever a marker is requested
 *    (`active` falls back to the canary where the format has no active form).
 */
const NATIVE_MARKER_TEMPLATES: ReadonlySet<TemplateId> = new Set([
  'php',
  'asp',
  'jsp',
  'cgi',
  'eicar',
]);

export function markerAppliedFor(template: TemplateId, marker: MarkerMode): boolean {
  if (template === 'bmp') return false;
  if (NATIVE_MARKER_TEMPLATES.has(template)) return true;
  return marker !== 'none';
}

export function buildTemplate(template: TemplateId, options: BuildTemplateOptions): BuiltTemplate {
  const { marker, archive } = options;
  // `none` means the plainest form; every other marker embeds the canary
  // (active diagnostics carry it too, where the format has one).
  const canary = marker === 'none' ? undefined : CANARY;

  switch (template) {
    case 'png':
      return { bytes: buildPng(canary), markerApplied: canary !== undefined };
    case 'jpeg':
      return { bytes: buildJpeg(canary), markerApplied: canary !== undefined };
    case 'gif':
      return { bytes: buildGif(canary), markerApplied: canary !== undefined };
    case 'bmp':
      // No text channel at all.
      return { bytes: buildBmp(), markerApplied: false };
    case 'tiff':
      return { bytes: buildTiff(canary), markerApplied: canary !== undefined };
    case 'svg':
      return { bytes: buildSvg(canary, marker), markerApplied: canary !== undefined };
    case 'pdf':
      return { bytes: buildPdf(canary, marker), markerApplied: canary !== undefined };
    case 'txt':
      return { bytes: buildTxt(canary, marker), markerApplied: canary !== undefined };
    case 'csv':
      return { bytes: buildCsv(canary, marker), markerApplied: canary !== undefined };
    case 'html':
      return { bytes: buildHtml(canary, marker), markerApplied: canary !== undefined };
    case 'xml':
      return { bytes: buildXml(canary, marker), markerApplied: canary !== undefined };
    case 'json':
      return { bytes: buildJson(canary, marker), markerApplied: canary !== undefined };
    case 'docx':
      return { bytes: buildDocx(canary, marker), markerApplied: canary !== undefined };
    case 'xlsx':
      return { bytes: buildXlsx(canary, marker), markerApplied: canary !== undefined };
    case 'zip':
      return {
        bytes: buildFixtureZip({ ...archive, canary }),
        markerApplied: canary !== undefined,
      };
    case 'php':
      return { bytes: buildPhp(), markerApplied: true };
    case 'asp':
      return { bytes: buildAsp(), markerApplied: true };
    case 'jsp':
      return { bytes: buildJsp(), markerApplied: true };
    case 'cgi':
      return { bytes: buildCgi(), markerApplied: true };
    case 'eicar':
      return { bytes: buildEicar(), markerApplied: true };
  }
}
