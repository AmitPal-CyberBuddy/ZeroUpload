/**
 * The test library: objective-grouped presets, each a complete starting plan.
 *
 * A preset is a *starting point*, not a black box: applying one replaces the
 * configuration in the centre pane, where every axis stays editable. The
 * groups follow the test objectives from the plan — size, type, filename,
 * mismatch, content, archive, edge — because that is how a tester thinks about
 * a checklist, not by file extension.
 */

import type { FixturePlan } from '../../lib/fixtures';
import { EXTENSION_AUTO } from '../../lib/fixtures';

/** Default target upload limit: 10 MiB, adjustable in the configure pane. */
export const DEFAULT_LIMIT_BYTES = 10 * 1024 * 1024;

export function defaultFixturePlan(): FixturePlan {
  return {
    templates: ['png'],
    extensions: [EXTENSION_AUTO],
    patterns: ['plain'],
    mimes: ['natural'],
    sizes: [
      { kind: 'natural' },
      { kind: 'limit', offset: -1 },
      { kind: 'limit', offset: 0 },
      { kind: 'limit', offset: 1 },
    ],
    sizeMode: 'pad',
    marker: 'canary',
    limitBytes: DEFAULT_LIMIT_BYTES,
    eicarOptIn: false,
    archive: { names: 'plain', entries: 8, depth: 1, padBytes: 0 },
  };
}

export type LibraryGroupId =
  | 'quick'
  | 'filenames'
  | 'mismatch'
  | 'sizes'
  | 'content'
  | 'archives'
  | 'edges';

export interface LibraryGroup {
  id: LibraryGroupId;
  label: string;
}

export const LIBRARY_GROUPS: LibraryGroup[] = [
  { id: 'quick', label: 'Quick presets' },
  { id: 'filenames', label: 'Extension & filename handling' },
  { id: 'mismatch', label: 'MIME mismatches' },
  { id: 'sizes', label: 'Size boundaries' },
  { id: 'content', label: 'Content diagnostics' },
  { id: 'archives', label: 'Archive limits' },
  { id: 'edges', label: 'Corruption & edge cases' },
];

export interface FixturePreset {
  id: string;
  label: string;
  hint: string;
  group: LibraryGroupId;
  plan: FixturePlan;
}

function plan(overrides: Partial<FixturePlan>): FixturePlan {
  return { ...defaultFixturePlan(), ...overrides };
}

export const FIXTURE_PRESETS: FixturePreset[] = [
  {
    id: 'baseline',
    label: 'Baseline canaries',
    hint: 'Matched PNG, PDF, TXT and CSV controls with the canary embedded.',
    group: 'quick',
    plan: plan({
      templates: ['png', 'pdf', 'txt', 'csv'],
      extensions: [EXTENSION_AUTO],
      sizes: [{ kind: 'natural' }],
    }),
  },
  {
    id: 'all-images',
    label: 'All supported image formats',
    hint: 'PNG, JPEG, GIF, BMP, TIFF and SVG as matched controls.',
    group: 'quick',
    plan: plan({
      templates: ['png', 'jpeg', 'gif', 'bmp', 'tiff', 'svg'],
      extensions: [EXTENSION_AUTO],
      sizes: [{ kind: 'natural' }],
    }),
  },
  {
    id: 'extension-bypass',
    label: 'Extension bypass names',
    hint: 'PNG bytes and PHP markers under case, double and alternate extensions.',
    group: 'filenames',
    plan: plan({
      templates: ['png', 'php'],
      extensions: ['.png', '.PNG', '.php.png', '.png.php', '.phtml'],
      sizes: [{ kind: 'natural' }],
    }),
  },
  {
    id: 'filename-hostile',
    label: 'Hostile filenames',
    hint: 'Unicode, bidi, control bytes, over-long, reserved, traversal, trailing dot/space, NTFS stream.',
    group: 'filenames',
    plan: plan({
      templates: ['png'],
      extensions: [EXTENSION_AUTO],
      patterns: [
        'unicode',
        'bidi',
        'control',
        'long',
        'reserved',
        'traversal',
        'trailing-dot',
        'trailing-space',
        'ads',
      ],
      sizes: [{ kind: 'natural' }],
    }),
  },
  {
    id: 'mime-mismatch',
    label: 'MIME mismatch matrix',
    hint: 'PNG, PDF and HTML with natural, octet-stream and image/jpeg declarations.',
    group: 'mismatch',
    plan: plan({
      templates: ['png', 'pdf', 'html'],
      extensions: [EXTENSION_AUTO],
      mimes: ['natural', 'application/octet-stream', 'image/jpeg'],
      sizes: [{ kind: 'natural' }],
    }),
  },
  {
    id: 'size-boundaries',
    label: 'Size boundaries',
    hint: 'PNG at empty, limit − 1, limit, limit + 1 and 2× limit — padded to exact bytes.',
    group: 'sizes',
    plan: plan({
      templates: ['png'],
      extensions: [EXTENSION_AUTO],
      sizes: [
        { kind: 'natural' },
        { kind: 'empty' },
        { kind: 'limit', offset: -1 },
        { kind: 'limit', offset: 0 },
        { kind: 'limit', offset: 1 },
        { kind: 'multiple', factor: 2 },
      ],
      sizeMode: 'pad',
    }),
  },
  {
    id: 'size-truncate',
    label: 'Truncated & empty files',
    hint: 'PNG, PDF and ZIP cut to 100 bytes, plus zero-byte files.',
    group: 'edges',
    plan: plan({
      templates: ['png', 'pdf', 'zip'],
      extensions: [EXTENSION_AUTO],
      sizes: [{ kind: 'empty' }, { kind: 'exact', bytes: 100 }],
      sizeMode: 'truncate',
    }),
  },
  {
    id: 'active-content',
    label: 'Active-content diagnostics',
    hint: 'Inert markers in HTML, SVG, PDF, XML, CSV and XLSX — canary values only.',
    group: 'content',
    plan: plan({
      templates: ['html', 'svg', 'pdf', 'xml', 'csv', 'xlsx'],
      extensions: [EXTENSION_AUTO],
      sizes: [{ kind: 'natural' }],
      marker: 'active',
    }),
  },
  {
    id: 'script-labels',
    label: 'Script-label markers',
    hint: 'PHP, ASP, JSP and CGI canaries under executable and innocent extensions.',
    group: 'content',
    plan: plan({
      templates: ['php', 'asp', 'jsp', 'cgi'],
      extensions: ['.php', '.phtml', '.asp', '.jsp', '.cgi', '.txt', '.png'],
      sizes: [{ kind: 'natural' }],
      marker: 'none',
    }),
  },
  {
    id: 'archive-entries',
    label: 'Archive entry-count limit',
    hint: 'A flat ZIP with 100 small entries — are entry limits enforced?',
    group: 'archives',
    plan: plan({
      templates: ['zip'],
      extensions: [EXTENSION_AUTO],
      sizes: [{ kind: 'natural' }],
      archive: { names: 'plain', entries: 100, depth: 1, padBytes: 0 },
    }),
  },
  {
    id: 'archive-nesting',
    label: 'Archive nesting depth',
    hint: 'A ZIP nested four levels deep, every level inside the caps.',
    group: 'archives',
    plan: plan({
      templates: ['zip'],
      extensions: [EXTENSION_AUTO],
      sizes: [{ kind: 'natural' }],
      archive: { names: 'plain', entries: 4, depth: 4, padBytes: 0 },
    }),
  },
  {
    id: 'archive-traversal',
    label: 'Archive traversal names',
    hint: 'Entries named ../../… — hostile names, inert bytes, never extracted here.',
    group: 'archives',
    plan: plan({
      templates: ['zip'],
      extensions: [EXTENSION_AUTO],
      sizes: [{ kind: 'natural' }],
      archive: { names: 'traversal', entries: 6, depth: 1, padBytes: 0 },
    }),
  },
  {
    id: 'archive-ratio',
    label: 'Archive compression ratio',
    hint: 'Zero-padded entries near the 100:1 line — the bomb cap, exercised safely.',
    group: 'archives',
    plan: plan({
      templates: ['zip'],
      extensions: [EXTENSION_AUTO],
      sizes: [{ kind: 'natural' }],
      archive: { names: 'plain', entries: 10, depth: 1, padBytes: 4096 },
    }),
  },
  {
    id: 'eicar',
    label: 'EICAR test file (opt-in)',
    hint: 'The 68-byte antivirus test string. Stays skipped until you enable the toggle.',
    group: 'edges',
    plan: plan({
      templates: ['eicar'],
      extensions: ['.com', '.txt'],
      sizes: [{ kind: 'natural' }],
      marker: 'none',
    }),
  },
];
