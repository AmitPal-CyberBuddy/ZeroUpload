/**
 * Declared MIME choices.
 *
 * The declared MIME is what the tester will put in the `Content-Type` of the
 * upload part. It is metadata the matrix varies deliberately: `natural` agrees
 * with the bytes, `application/octet-stream` says nothing, and the curated
 * mismatches are the interesting cases - a PNG the sender calls `image/jpeg`,
 * a PDF sent as `text/plain`. The engine never sends any of it anywhere; the
 * manifest records the choice so the evidence matches the request.
 */

import type { TemplateId } from './types';

/** Natural (true) MIME type per template. */
export const TEMPLATE_MIME: Record<TemplateId, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tiff: 'image/tiff',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  txt: 'text/plain',
  csv: 'text/csv',
  html: 'text/html',
  xml: 'application/xml',
  json: 'application/json',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  zip: 'application/zip',
  php: 'text/x-php',
  asp: 'text/asp',
  jsp: 'application/x-jsp',
  cgi: 'text/x-script-perl',
  eicar: 'text/plain',
};

/** Human labels for templates - used in the library and result rows. */
export const TEMPLATE_LABEL: Record<TemplateId, string> = {
  png: 'PNG image',
  jpeg: 'JPEG image',
  gif: 'GIF image',
  bmp: 'BMP image',
  tiff: 'TIFF image',
  svg: 'SVG image',
  pdf: 'PDF document',
  txt: 'Plain text',
  csv: 'CSV table',
  html: 'HTML page',
  xml: 'XML document',
  json: 'JSON document',
  docx: 'Word document (DOCX)',
  xlsx: 'Spreadsheet (XLSX)',
  zip: 'ZIP archive',
  php: 'PHP canary marker',
  asp: 'ASP canary marker',
  jsp: 'JSP canary marker',
  cgi: 'CGI canary marker',
  eicar: 'EICAR test string',
};

/** Canonical extension for each template - used for mismatch diagnostics. */
export const TEMPLATE_EXTENSION: Record<TemplateId, string> = {
  png: '.png',
  jpeg: '.jpg',
  gif: '.gif',
  bmp: '.bmp',
  tiff: '.tiff',
  svg: '.svg',
  pdf: '.pdf',
  txt: '.txt',
  csv: '.csv',
  html: '.html',
  xml: '.xml',
  json: '.json',
  docx: '.docx',
  xlsx: '.xlsx',
  zip: '.zip',
  php: '.php',
  asp: '.asp',
  jsp: '.jsp',
  cgi: '.cgi',
  eicar: '.com',
};

/** The two sentinel values a plan may contain instead of a literal MIME. */
export const MIME_NATURAL = 'natural';
export const MIME_OCTET = 'application/octet-stream';

/**
 * The full curated list the UI offers as chips. Deliberately short: these are
 * the values that appear in real upload probes, not an exhaustive MIME
 * registry.
 */
export const MIME_CHOICES: string[] = [
  MIME_NATURAL,
  MIME_OCTET,
  'image/png',
  'image/jpeg',
  'image/svg+xml',
  'application/pdf',
  'text/plain',
  'text/html',
  'text/csv',
  'application/json',
  'application/xml',
  'application/zip',
  'multipart/form-data',
];

/**
 * A plausible wrong MIME for mismatch matrices: one step away from the truth
 * in the direction attackers actually use (content looks like one type, the
 * sender claims another).
 */
export function wrongMimeFor(template: TemplateId): string {
  const natural = TEMPLATE_MIME[template];
  const imageish = natural.startsWith('image/');
  if (imageish) return natural === 'image/png' ? 'image/jpeg' : 'image/png';
  if (natural === 'application/pdf') return 'text/plain';
  if (natural.startsWith('text/')) return 'application/octet-stream';
  if (natural === 'application/zip') return 'application/pdf';
  return 'application/octet-stream';
}

/** Resolves a plan mime value to the literal string to declare. */
export function resolveMime(choice: string, template: TemplateId): string {
  if (choice === MIME_NATURAL) return TEMPLATE_MIME[template];
  return choice;
}
