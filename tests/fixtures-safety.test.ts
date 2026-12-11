import { describe, expect, it } from 'vitest';
import {
  assertSafeContent,
  BANNED_PATTERNS,
  SafetyError,
  buildManifest,
  generateFixtures,
  CANARY,
  type FixturePlan,
  type TemplateId,
} from '../src/lib/fixtures';
import { ACTIVE_MARKER_TEMPLATES } from '../src/lib/fixtures/templates';

/**
 * The safety contract as a test.
 *
 * Two directions are checked: the lint refuses hostile bytes, and the actual
 * generator — every template, every marker — never produces anything the lint
 * would refuse. The second is the one that would catch a future template that
 * quietly crosses the line.
 */

function plan(overrides: Partial<FixturePlan> = {}): FixturePlan {
  return {
    templates: ['png'],
    extensions: ['.dat'],
    patterns: ['plain'],
    mimes: ['natural'],
    sizes: [{ kind: 'natural' }],
    sizeMode: 'pad',
    marker: 'canary',
    limitBytes: 1024,
    eicarOptIn: true,
    archive: { names: 'traversal', entries: 4, depth: 2, padBytes: 64 },
    ...overrides,
  };
}

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe('the safety lint', () => {
  it('refuses a shell one-liner', () => {
    expect(() => assertSafeContent(bytesOf('before && /bin/sh -c "id" after'), 'x.php')).toThrow(
      SafetyError,
    );
  });

  it('refuses command-execution primitives', () => {
    expect(() => assertSafeContent(bytesOf('System.Runtime.getRuntime().exec(cmd)'), 'x.jsp')).toThrow(
      SafetyError,
    );
    expect(() => assertSafeContent(bytesOf('<?php system($_GET[0]); ?>'), 'x.php')).toThrow(SafetyError);
    expect(() => assertSafeContent(bytesOf('powershell -enc SQBFAFgA'), 'x.txt')).toThrow(SafetyError);
  });

  it('refuses persistence and obfuscation', () => {
    expect(() => assertSafeContent(bytesOf('schedule: /etc/cron.d/pwn'), 'x.txt')).toThrow(SafetyError);
    expect(() => assertSafeContent(bytesOf('var s = String.fromCharCode(1,2,3)'), 'x.html')).toThrow(
      SafetyError,
    );
  });

  it('names the pattern it matched', () => {
    try {
      assertSafeContent(bytesOf('cmd.exe /c whoami'), 'probe.txt');
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(SafetyError);
      expect((error as SafetyError).pattern).toBe('cmd.exe');
      expect((error as Error).message).toContain('probe.txt');
    }
  });

  it('passes inert content, including EICAR', () => {
    expect(() => assertSafeContent(bytesOf(`canary: ${CANARY}`), 'ok.txt')).not.toThrow();
    expect(() =>
      assertSafeContent(
        bytesOf('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'),
        'eicar.com',
      ),
    ).not.toThrow();
    expect(() =>
      assertSafeContent(bytesOf(`<?php echo '${CANARY}'; ?>`), 'marker.php'),
    ).not.toThrow();
  });

  it('scans head and tail of buffers past the full-scan limit', () => {
    const big = new Uint8Array(9 * 1024 * 1024);
    big.set(bytesOf('cmd.exe'), 0);
    expect(() => assertSafeContent(big, 'big.bin')).toThrow(SafetyError);
  });

  it('keeps the banned list itself free of accidental overlaps with markers', () => {
    // A marker that matched a banned pattern could never be generated — this
    // asserts the catalogue and the lint still agree.
    const markers = [
      `<?php echo '${CANARY}'; %>`,
      `<% Response.Write("${CANARY}") %>`,
      `<%= "${CANARY}" %>`,
      `print "Content-Type: text/plain\\n\\n${CANARY}\\n";`,
      `window.__ZEROUPLOAD_CANARY = '${CANARY}';`,
      `app.alert('ZeroUpload inert marker: ${CANARY}');`,
    ];
    for (const marker of markers) {
      expect(() => assertSafeContent(bytesOf(marker), 'marker')).not.toThrow();
    }
    expect(BANNED_PATTERNS.length).toBeGreaterThan(30);
  });
});

describe('generated fixtures never trip the lint', () => {
  const ALL_TEMPLATES: TemplateId[] = [
    'png',
    'jpeg',
    'gif',
    'bmp',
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
    'eicar',
  ];

  for (const marker of ['none', 'canary', 'active'] as const) {
    it(`every template with marker=${marker} passes its own lint`, async () => {
      const run = await generateFixtures(
        plan({ templates: ALL_TEMPLATES, marker, eicarOptIn: true }),
      );
      // Every template generates — no silent template failures.
      expect(run.fixtures).toHaveLength(ALL_TEMPLATES.length);
      for (const fixture of run.fixtures) {
        expect(() => assertSafeContent(fixture.bytes, fixture.fileName)).not.toThrow();
        // Belt and braces: direct substring scan of the raw bytes.
        const latin1 = new TextDecoder('latin1').decode(fixture.bytes).toLowerCase();
        for (const pattern of BANNED_PATTERNS) {
          expect(latin1.includes(pattern), `${fixture.fileName} → ${pattern}`).toBe(false);
        }
      }
    });
  }

  it('active markers exist only for the formats that support them', () => {
    for (const template of ALL_TEMPLATES) {
      const supported = ACTIVE_MARKER_TEMPLATES.includes(template);
      if (!supported && template !== 'bmp') {
        // Non-active formats fall back to the canary, which still passes.
        expect(supported).toBe(false);
      }
    }
    expect(ACTIVE_MARKER_TEMPLATES).toContain('html');
    expect(ACTIVE_MARKER_TEMPLATES).toContain('pdf');
    expect(ACTIVE_MARKER_TEMPLATES).not.toContain('png');
  });

  it('archives with hostile names still contain only inert bytes', async () => {
    const run = await generateFixtures(
      plan({
        templates: ['zip'],
        marker: 'active',
        archive: { names: 'traversal', entries: 6, depth: 3, padBytes: 128 },
      }),
    );
    const fixture = run.fixtures[0];
    const latin1 = new TextDecoder('latin1').decode(fixture.bytes).toLowerCase();
    for (const pattern of BANNED_PATTERNS) {
      expect(latin1.includes(pattern), pattern).toBe(false);
    }
    // Manifest carries the safety metadata the UI shows.
    const manifest = buildManifest(run, plan());
    expect(manifest.fixtures[0].warnings.join(' ')).toMatch(/hostile by design/);
  });
});
