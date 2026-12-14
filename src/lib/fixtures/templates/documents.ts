/**
 * Document templates: PDF, text-family files and minimal OOXML packages.
 *
 * PDFs are assembled with real xref offsets (verified in tests by re-reading
 * `startxref`), OOXML files are tiny but structurally complete packages that
 * open in Word and Excel, and the text family carries the canary where the
 * format is text at all. The `active` marker is the inert diagnostic for each
 * type — never a gadget.
 */

import type { MarkerMode } from '../types';
import {
  CANARY,
  csvActiveRows,
  htmlActiveMarker,
  pdfActiveJs,
  xmlActiveEntity,
} from '../markers';
import { packZip, strToU8 } from './pack';

/* ---------------------------------- TXT ---------------------------------- */

export function buildTxt(canary: string | undefined, marker: MarkerMode): Uint8Array {
  const lines = [
    'ZeroUpload upload test fixture',
    'Local generation only. This file is inert.',
    marker === 'canary' || marker === 'active' ? `canary: ${canary ?? CANARY}` : 'value: ok',
    'end',
  ];
  return new TextEncoder().encode(`${lines.join('\n')}\n`);
}

/* ---------------------------------- CSV ---------------------------------- */

export function buildCsv(canary: string | undefined, marker: MarkerMode): Uint8Array {
  const rows: string[] = ['id,label,value'];
  rows.push(`1,${marker === 'none' ? 'baseline' : (canary ?? CANARY)},ok`);
  if (marker === 'active') {
    // Canonical CSV-injection prefixes, arithmetic only.
    for (const [index, formula] of csvActiveRows().entries()) {
      rows.push(`${index + 2},${formula},formula-probe`);
    }
  } else {
    rows.push('2,second-row,42');
  }
  // RFC 4180: CRLF line endings, quoted when needed.
  return new TextEncoder().encode(`${rows.join('\r\n')}\r\n`);
}

/* --------------------------------- HTML ---------------------------------- */

export function buildHtml(canary: string | undefined, marker: MarkerMode): Uint8Array {
  const body =
    marker === 'active'
      ? htmlActiveMarker()
      : `<p>ZeroUpload upload test fixture.</p>\n<p>${marker === 'canary' ? (canary ?? CANARY) : 'inert'}</p>`;
  const html =
    `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n` +
    `<title>ZeroUpload fixture</title>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
  return new TextEncoder().encode(html);
}

/* ---------------------------------- XML ---------------------------------- */

export function buildXml(canary: string | undefined, marker: MarkerMode): Uint8Array {
  if (marker === 'active') {
    // External entity -> a .invalid host that can never resolve. No file://.
    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n${xmlActiveEntity()}\n` +
      `<canary xmlns="https://zeroupload.invalid/ns">${canary ?? CANARY} &xxe;</canary>\n`;
    return new TextEncoder().encode(xml);
  }
  const text = marker === 'canary' ? (canary ?? CANARY) : 'inert';
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n<canary xmlns="https://zeroupload.invalid/ns">${text}</canary>\n`;
  return new TextEncoder().encode(xml);
}

/* --------------------------------- JSON ---------------------------------- */

export function buildJson(canary: string | undefined, marker: MarkerMode): Uint8Array {
  const doc = {
    fixture: 'zeroupload-upload-test',
    inert: true,
    canary: marker === 'none' ? null : (canary ?? CANARY),
    note: 'Generated locally. Never uploaded by ZeroUpload.',
  };
  return new TextEncoder().encode(`${JSON.stringify(doc, null, 2)}\n`);
}

/* ---------------------------------- PDF ---------------------------------- */

function pdfEscape(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * A one-page PDF with correct xref offsets. `active` adds an OpenAction that
 * alerts the canary — a viewer diagnostic whose support varies by reader, as
 * the UI states.
 */
export function buildPdf(canary: string | undefined, marker: MarkerMode): Uint8Array {
  const text = marker === 'none' ? 'ZeroUpload upload test fixture' : (canary ?? CANARY);
  const openAction =
    marker === 'active' ? `/OpenAction << /S /JavaScript /JS (${pdfEscape(pdfActiveJs())}) >> ` : '';

  const objects = [
    `<< /Type /Catalog ${openAction}/Pages 2 0 R >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 160] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    '', // stream object, built below
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];

  const stream = `BT /F1 13 Tf 24 80 Td (${pdfEscape(text)}) Tj ET`;
  objects[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;

  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = body.length;
  body += `xref\n0 ${objects.length + 1}\n`;
  body += '0000000000 65535 f \n';
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

/* --------------------------------- DOCX ---------------------------------- */

const CONTENT_TYPES_HEAD =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>';

const RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_DOC_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument';

export function buildDocx(canary: string | undefined, marker: MarkerMode): Uint8Array {
  const text = marker === 'none' ? 'ZeroUpload upload test fixture' : (canary ?? CANARY);
  const document =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body><w:p><w:r><w:t>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</w:t></w:r></w:p>` +
    '</w:body></w:document>';

  return packZip({
    '[Content_Types].xml': strToU8(
      `${CONTENT_TYPES_HEAD}<Override PartName="/word/document.xml" ` +
        'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${RELS_NS}">` +
        `<Relationship Id="rId1" Type="${OFFICE_DOC_REL}" Target="word/document.xml"/></Relationships>`,
    ),
    'word/document.xml': strToU8(document),
  });
}

/* --------------------------------- XLSX ---------------------------------- */

export function buildXlsx(canary: string | undefined, marker: MarkerMode): Uint8Array {
  const text = marker === 'none' ? 'baseline' : (canary ?? CANARY);
  const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const rows =
    `<row r="1"><c r="A1" t="inlineStr"><is><t>${escapeXml(text)}</t></is></c></row>` +
    (marker === 'active'
      ? csvActiveRows()
          .map((formula, index) => `<row r="${index + 2}"><c r="A${index + 2}"><f>${formula}</f></c></row>`)
          .join('')
      : '<row r="2"><c r="A2" t="inlineStr"><is><t>second-row</t></is></c></row>');

  const sheet =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<sheetData>${rows}</sheetData></worksheet>`;

  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="Canary" sheetId="1" r:id="rId1"/></sheets></workbook>';

  const workbookRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${RELS_NS}">` +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" ' +
    'Target="worksheets/sheet1.xml"/></Relationships>';

  const contentTypes =
    `${CONTENT_TYPES_HEAD}<Override PartName="/xl/workbook.xml" ` +
    'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ' +
    'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>';

  return packZip({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${RELS_NS}">` +
        `<Relationship Id="rId1" Type="${OFFICE_DOC_REL}" Target="xl/workbook.xml"/></Relationships>`,
    ),
    'xl/workbook.xml': strToU8(workbook),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRels),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  });
}
