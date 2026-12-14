import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import { render } from './render';

/**
 * Pentester Mode end to end: the header switch, the real route, the
 * acknowledgement gate, and the workbench producing a run. The engine itself
 * is covered by the Node suite — these tests own the parts only the browser
 * can prove: that the gate really blocks, that the matrix preview matches the
 * run, that caps refuse before generation, and that EICAR stays opt-in
 * through the UI.
 */

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const match = [...container.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === label,
  );
  if (!match) throw new Error(`no button labelled "${label}"`);
  return match;
}

/** Preset buttons carry a hint line, so they match on their label span. */
function preset(container: HTMLElement, label: string): HTMLButtonElement {
  const match = [...container.querySelectorAll('.fx-preset')].find(
    (item) => item.querySelector('.fx-preset__label')?.textContent === label,
  );
  if (!match) throw new Error(`no preset labelled "${label}"`);
  return match as HTMLButtonElement;
}

/** Poll inside act() until the lazy route chunk has rendered its target. */
async function waitFor(
  get: () => Element | null,
  what: string,
  timeoutMs = 5000,
): Promise<Element> {
  const start = Date.now();
  for (;;) {
    const found = get();
    if (found) return found;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
  }
}

/** Let pending promises (lazy chunks, the async generator) settle. */
async function flush(rounds = 3) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function enterWorkbench(page: { container: HTMLElement }) {
  const confirm = (await waitFor(
    () => page.container.querySelector('.fixtures-gate__confirm input'),
    'the gate confirmation checkbox',
  )) as HTMLInputElement;
  await act(async () => {
    confirm.click();
  });
  await act(async () => {
    button(page.container, 'Enter fixture workbench').click();
  });
  await waitFor(() => page.container.querySelector('.fx-grid'), 'the workbench');
}

beforeEach(() => {
  localStorage.clear();
});

describe('the authorization gate', () => {
  it('shows the acknowledgement before the workbench exists in the DOM', async () => {
    const page = await render(<App />, { route: '/test-fixtures/' });

    const gate = await waitFor(() => page.container.querySelector('.fixtures-gate'), 'the gate');
    expect(gate).not.toBeNull();
    expect(page.container.querySelector('h1')?.textContent).toContain('Upload Test Fixtures');
    // The workbench must not be reachable before the gate is granted.
    expect(page.container.querySelector('.fx-grid')).toBeNull();
    expect(button(page.container, 'Enter fixture workbench').disabled).toBe(true);
    expect(page.errors, page.errors.join('\n')).toEqual([]);

    await page.unmount();
  });

  it('opens the workbench once the confirmation is checked', async () => {
    const page = await render(<App />, { route: '/test-fixtures/' });
    await enterWorkbench(page);

    expect(page.container.textContent).toContain('Test library');
    expect(page.container.textContent).toContain('Matrix configuration');
    expect(page.container.textContent).toContain('Preview & manifest');
    expect(localStorage.getItem('zeroupload.fixtures.ack')).toBe('authorized-testing/v1');
    expect(page.errors, page.errors.join('\n')).toEqual([]);

    await page.unmount();
  });
});

describe('the fixture workbench', () => {
  it('applies a preset and generates exactly the previewed run', async () => {
    const page = await render(<App />, { route: '/test-fixtures/' });
    await enterWorkbench(page);

    await act(async () => {
      preset(page.container, 'All supported image formats').click();
    });
    const preview = await waitFor(
      () => page.container.querySelector('[data-testid="fx-preview"]'),
      'the preview',
    );
    expect(preview.textContent).toContain('6 files');

    await act(async () => {
      button(page.container, 'Generate 6 files').click();
    });
    await waitFor(
      () => page.container.querySelector('.fx-row'),
      'the first result row',
    );
    await flush();

    const rows = page.container.querySelectorAll('.fx-row');
    expect(rows).toHaveLength(6);
    expect(page.container.textContent).toContain('Download all (ZIP)');
    expect(page.container.querySelector('.fx-row__name')?.textContent).toMatch(
      /\.(png|jpg|gif|bmp|tif|svg)$/,
    );
    expect(page.container.querySelector('.fx-row__meta')?.textContent).toContain('SHA-256');
    // Detected type and extension sit next to the declaration they contradict.
    expect(page.container.querySelector('.fx-row__meta')?.textContent).toContain('Detected');
    expect(page.container.querySelector('.fx-row__meta')?.textContent).toContain('Extension');
    // Honest badge: a pristine natural file claims exactly "Valid".
    expect(page.container.querySelector('.fx-validity')?.textContent).toBe('Valid');
    // SHA-256 (short + copy).
    button(page.container, 'Copy hash');
    expect(page.errors, page.errors.join('\n')).toEqual([]);

    await page.unmount();
  });

  it('refuses a matrix past the file cap before any bytes are built', async () => {
    const page = await render(<App />, { route: '/test-fixtures/' });
    await enterWorkbench(page);

    // 4 templates x 7 extensions = 28, x 3 sizes = 84 cells — over the 60 cap.
    await act(async () => {
      preset(page.container, 'Script-label markers').click();
    });
    await act(async () => {
      button(page.container, 'empty (0 B)').click();
    });
    await act(async () => {
      button(page.container, 'limit').click();
    });

    expect(page.container.textContent).toContain('Over the file cap');
    expect(button(page.container, 'Generate 84 files').disabled).toBe(true);
    expect(page.container.querySelector('.fx-row')).toBeNull();

    await page.unmount();
  });

  it('holds EICAR back until the toggle is flipped, then warns about quarantine', async () => {
    const page = await render(<App />, { route: '/test-fixtures/' });
    await enterWorkbench(page);

    await act(async () => {
      preset(page.container, 'EICAR test file (opt-in)').click();
    });
    await act(async () => {
      button(page.container, 'Generate 0 files').click();
    });
    await flush();

    expect(page.container.querySelectorAll('.fx-row')).toHaveLength(0);
    expect(page.container.textContent).toContain('opt-in');

    const toggle = page.container.querySelector<HTMLInputElement>('.switch input');
    expect(toggle, 'EICAR toggle missing').not.toBeNull();
    await act(async () => {
      toggle!.click();
    });
    await act(async () => {
      button(page.container, 'Generate 2 files').click();
    });
    await waitFor(
      () => page.container.querySelector('.fx-row'),
      'the EICAR result rows',
    );

    expect(page.container.querySelectorAll('.fx-row')).toHaveLength(2);
    expect(page.container.textContent).toContain('quarantine');

    await page.unmount();
  });
});

describe('the mode switch', () => {
  it('crosses into Pentester Mode and restores the exact place on the way back', async () => {
    const page = await render(<App />, { route: '/tools/merge-pdf' });
    await waitFor(() => page.container.querySelector('h1'), 'the tool page');

    const segments = [...page.container.querySelectorAll<HTMLButtonElement>('.mode-switch__seg')];
    expect(segments.map((segment) => segment.textContent?.trim())).toEqual([
      'File Tools',
      'Pentester Mode',
    ]);
    expect(segments[0].getAttribute('aria-current')).toBe('page');

    await act(async () => {
      segments[1].click();
    });
    const gate = await waitFor(() => page.container.querySelector('.fixtures-gate'), 'the gate');
    expect(gate).not.toBeNull();
    // The one-shot sweep marks the crossing.
    const sweep = page.container.querySelector('.mode-sweep');
    expect(sweep).not.toBeNull();
    expect(sweep?.getAttribute('aria-hidden')).toBe('true');

    const back = [...page.container.querySelectorAll<HTMLButtonElement>('.mode-switch__seg')][0];
    await act(async () => {
      back.click();
    });
    await waitFor(
      () =>
        page.container.querySelector('h1')?.textContent?.includes('Merge')
          ? page.container.querySelector('h1')
          : null,
      'the tool we came from',
    );

    // Back through history: the tool the reader came from, not a generic home.
    expect(page.errors, page.errors.join('\n')).toEqual([]);

    await page.unmount();
  });

  it('offers Pentester Mode from the command palette', async () => {
    const page = await render(<App />, { route: '/' });
    await waitFor(() => page.container.querySelector('.mode-switch'), 'the header');

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }),
      );
    });
    const input = (await waitFor(
      () => page.container.querySelector<HTMLInputElement>('input[placeholder^="Search tools"]'),
      'the palette input',
    )) as HTMLInputElement;

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value',
      )!.set!;
      setter.call(input, 'fixture');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const entry = (await waitFor(
      () =>
        [...page.container.querySelectorAll<HTMLButtonElement>('.palette button')].find((item) =>
          item.textContent?.includes('Pentester Mode'),
        ) ?? null,
      'the Pentester Mode palette entry',
    )) as HTMLButtonElement;

    await act(async () => {
      entry.click();
    });
    await waitFor(() => page.container.querySelector('.fixtures-gate'), 'the gate');
    expect(page.errors, page.errors.join('\n')).toEqual([]);

    await page.unmount();
  });
});

describe('exports and pane tabs', () => {
  it('hands every export a blob, then clears the run', async () => {
    const page = await render(<App />, { route: '/test-fixtures/' });
    await enterWorkbench(page);

    await act(async () => {
      preset(page.container, 'Baseline canaries').click();
    });
    await act(async () => {
      button(page.container, 'Generate 4 files').click();
    });
    await waitFor(() => page.container.querySelector('.fx-row'), 'the result rows');

    const createObjectURL = URL.createObjectURL as ReturnType<typeof vi.fn>;
    const before = createObjectURL.mock.calls.length;
    await act(async () => {
      button(page.container, 'JSON').click();
    });
    await act(async () => {
      button(page.container, 'CSV').click();
    });
    await act(async () => {
      button(page.container, 'Download all (ZIP)').click();
    });

    const blobs = createObjectURL.mock.calls
      .slice(before)
      .map((call) => call[0] as Blob);
    expect(blobs).toHaveLength(3);
    expect(blobs.map((blob) => blob.type)).toEqual([
      'application/json',
      'text/csv',
      'application/zip',
    ]);

    await act(async () => {
      button(page.container, 'Clear').click();
    });
    expect(page.container.querySelector('.fx-row')).toBeNull();
    expect(page.container.textContent).toContain('No fixtures yet');
    expect(page.errors, page.errors.join('\n')).toEqual([]);

    await page.unmount();
  });

  it('switches panes with the tabs (the layout below 980 px)', async () => {
    const page = await render(<App />, { route: '/test-fixtures/' });
    await enterWorkbench(page);

    const slot = (name: string) => page.container.querySelector(`.fx-slot--${name}`);
    // Configure is where an applied preset lands.
    expect(slot('config')?.classList.contains('is-tab-active')).toBe(true);
    expect(slot('results')?.classList.contains('is-tab-active')).toBe(false);

    await act(async () => {
      button(page.container, 'Results').click();
    });
    expect(slot('results')?.classList.contains('is-tab-active')).toBe(true);
    expect(slot('config')?.classList.contains('is-tab-active')).toBe(false);

    await act(async () => {
      button(page.container, 'Library').click();
    });
    expect(slot('library')?.classList.contains('is-tab-active')).toBe(true);
    expect(slot('config')?.classList.contains('is-tab-active')).toBe(false);
    expect(page.errors, page.errors.join('\n')).toEqual([]);

    await page.unmount();
  });
});
