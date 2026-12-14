import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PdfCompressorTool from '../../src/tools/pdf/PdfCompressorTool';

const pdf = vi.hoisted(() => ({
  describePdf: vi.fn(),
  compressPdf: vi.fn(),
  pdfBytesToBlob: vi.fn(),
}));

vi.mock('../../src/lib/pdf/pdf', () => pdf);

import { render } from './render';

const PAGE = {
  index: 0,
  width: 595,
  height: 842,
  originX: 0,
  originY: 0,
  rotation: 0,
};

function button(container: HTMLElement, text: string): HTMLButtonElement {
  const match = [...container.querySelectorAll('button')].find((item) =>
    item.textContent?.replace(/\s+/g, ' ').trim() === text,
  );
  expect(match, `no button labelled ${text}`).toBeDefined();
  return match!;
}

async function chooseFile(page: Awaited<ReturnType<typeof render>>, name = 'scan.pdf', type = 'application/pdf') {
  const input = page.container.querySelector<HTMLInputElement>('input[type="file"]');
  expect(input).not.toBeNull();
  Object.defineProperty(input, 'files', {
    value: [new File([new Uint8Array(4096)], name, { type })],
    configurable: true,
  });
  await act(async () => {
    input!.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(() => {
  pdf.describePdf.mockReset().mockResolvedValue([PAGE]);
  pdf.compressPdf.mockReset();
  pdf.pdfBytesToBlob.mockReset().mockImplementation(
    (bytes: Uint8Array) => new Blob([bytes as BlobPart], { type: 'application/pdf' }),
  );
});

describe('PDF Compressor', () => {
  it('loads a PDF, applies a preset, and shows the measured output and download', async () => {
    pdf.compressPdf.mockResolvedValue({
      bytes: new Uint8Array(1024),
      pageCount: 1,
      compression: { imagesCompressed: 3, imagesSkipped: 1, imageBytesSaved: 3072 },
    });
    const page = await render(<PdfCompressorTool />);

    expect(page.errors).toEqual([]);
    await chooseFile(page);

    expect(pdf.describePdf).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'scan.pdf', size: 4096 }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(page.container.textContent).toContain('1 page');
    expect(page.container.textContent).toContain('Text & vectors kept');
    expect(pdf.compressPdf).not.toHaveBeenCalled();

    await act(async () => button(page.container, 'Max savings').click());
    const quality = [...page.container.querySelectorAll<HTMLInputElement>('input[type="range"]')]
      .find((input) => page.container.querySelector(`label[for="${input.id}"]`)?.textContent === 'Image quality');
    expect(quality?.value).toBe('40');

    await act(async () => button(page.container, 'Compress PDF').click());

    expect(pdf.compressPdf).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'scan.pdf' }),
      { quality: 0.4, maxDimension: 1000 },
      expect.objectContaining({ signal: expect.any(AbortSignal), onProgress: expect.any(Function) }),
    );
    expect(page.container.querySelector('.result__title')?.textContent).toContain('75% smaller');
    expect([...page.container.querySelectorAll('.compare__value')].map((node) => node.textContent?.trim()))
      .toEqual(['4 KB', '1 KB']);
    expect(page.container.querySelector('.result .badge')?.textContent).toContain('3 images optimized');
    expect(page.container.textContent).toContain('1 supported image left unchanged');
    expect(page.container.textContent).toContain('scan-compressed.pdf');
    expect(button(page.container, 'Download compressed PDF')).toBeDefined();
    expect(page.container.querySelector('.result__preview')).toBeNull();
    await page.unmount();
  });

  it('rejects a non-PDF before trying to read it', async () => {
    const page = await render(<PdfCompressorTool />);
    await chooseFile(page, 'photo.jpg', 'image/jpeg');

    expect(pdf.describePdf).not.toHaveBeenCalled();
    expect(page.container.textContent).toContain('photo.jpg is not a supported file type here.');
    expect(page.container.querySelector('input[type="file"]')).not.toBeNull();
    await page.unmount();
  });

  it('shows a decode failure without leaving a stale document loaded', async () => {
    pdf.describePdf.mockRejectedValue(new Error('The PDF could not be parsed.'));
    const page = await render(<PdfCompressorTool />);
    await chooseFile(page);

    expect(page.container.textContent).toContain('The PDF could not be parsed');
    expect(page.container.querySelector('.filecard')).toBeNull();
    expect(pdf.compressPdf).not.toHaveBeenCalled();
    await page.unmount();
  });

  it('reports the 300-page limit before a document is loaded', async () => {
    pdf.describePdf.mockResolvedValue(Array.from({ length: 301 }, (_, index) => ({ ...PAGE, index })));
    const page = await render(<PdfCompressorTool />);
    await chooseFile(page);

    expect(page.container.textContent).toContain('300 pages');
    expect(page.container.querySelector('.filecard')).toBeNull();
    expect(pdf.compressPdf).not.toHaveBeenCalled();
    await page.unmount();
  });

  it('does not let a slow earlier file overwrite a newer selection', async () => {
    let finishOld!: (pages: typeof PAGE[]) => void;
    pdf.describePdf.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
      .mockResolvedValueOnce([PAGE]);
    const page = await render(<PdfCompressorTool />);
    await chooseFile(page, 'old.pdf');
    await chooseFile(page, 'new.pdf');

    expect(page.container.textContent).toContain('new.pdf');
    expect(page.container.textContent).not.toContain('old.pdf');
    await act(async () => { finishOld([{ ...PAGE, index: 1 }, PAGE]); });
    expect(page.container.textContent).toContain('new.pdf');
    expect(page.container.textContent).not.toContain('old.pdf');
    expect(page.container.textContent).toContain('1 page');
    expect(page.container.querySelector('input[type="file"]')).toBeNull();
    await page.unmount();
  });

  it('cancels an in-flight document read when the workspace is cleared', async () => {
    let finish!: (pages: typeof PAGE[]) => void;
    pdf.describePdf.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const page = await render(<PdfCompressorTool />);
    await chooseFile(page, 'old.pdf');
    const signal = pdf.describePdf.mock.calls[0][1].signal as AbortSignal;
    await act(async () => { button(page.container, 'Cancel reading').click(); });
    await act(async () => { finish([PAGE]); });

    expect(signal.aborted).toBe(true);
    expect(page.container.querySelector('.filecard')).toBeNull();
    expect(page.container.textContent).not.toContain('old.pdf');
    expect(page.container.querySelector('input[type="file"]')).not.toBeNull();
    await page.unmount();
  });

  it('cancels in flight work and never publishes a late result', async () => {
    let finish!: (value: {
      bytes: Uint8Array;
      pageCount: number;
      compression: { imagesCompressed: number; imagesSkipped: number; imageBytesSaved: number };
    }) => void;
    pdf.compressPdf.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const page = await render(<PdfCompressorTool />);
    await chooseFile(page);
    await act(async () => button(page.container, 'Compress PDF').click());

    const running = page.container.querySelector<HTMLButtonElement>('.run-action .btn--primary');
    expect(running?.textContent).toContain('Compressing…');
    expect(running?.disabled).toBe(true);
    expect(page.container.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('0');
    expect(button(page.container, 'Cancel')).toBeDefined();
    expect(page.container.querySelector('.filecard__actions button')).toBeNull();
    expect([...page.container.querySelectorAll<HTMLInputElement>('input[type="range"]')]
      .every((input) => input.disabled)).toBe(true);
    expect([...page.container.querySelectorAll<HTMLButtonElement>('.segmented__option')]
      .every((input) => input.disabled)).toBe(true);

    await act(async () => button(page.container, 'Cancel').click());
    await act(async () => {
      finish({
        bytes: new Uint8Array(1024),
        pageCount: 1,
        compression: { imagesCompressed: 1, imagesSkipped: 0, imageBytesSaved: 3072 },
      });
    });

    expect(page.container.textContent).toContain('Cancelled — nothing was saved');
    expect(page.container.querySelector('.result')).toBeNull();
    expect(page.container.querySelector('[role="progressbar"]')).toBeNull();
    const signal = pdf.compressPdf.mock.calls[0][2].signal as AbortSignal;
    await page.unmount();
    expect(signal.aborted).toBe(true);
  });

  it('reports a larger rewrite without claiming a saving', async () => {
    pdf.compressPdf.mockResolvedValue({
      bytes: new Uint8Array(8192),
      pageCount: 1,
      compression: { imagesCompressed: 1, imagesSkipped: 0, imageBytesSaved: 1 },
    });
    const page = await render(<PdfCompressorTool />);
    await chooseFile(page);
    await act(async () => button(page.container, 'Compress PDF').click());

    expect(page.container.querySelector('.result__title')?.textContent).toContain('Output is larger');
    expect([...page.container.querySelectorAll('.compare__value')].map((node) => node.textContent?.trim()))
      .toEqual(['4 KB', '8 KB']);
    await page.unmount();
  });

  it('reports an unchanged result instead of claiming a saving', async () => {
    pdf.compressPdf.mockResolvedValue({
      bytes: new Uint8Array(4096),
      pageCount: 1,
      compression: { imagesCompressed: 0, imagesSkipped: 0, imageBytesSaved: 0 },
    });
    const page = await render(<PdfCompressorTool />);
    await chooseFile(page);
    await act(async () => button(page.container, 'Compress PDF').click());

    expect(page.container.querySelector('.result__title')?.textContent).toContain('No size reduction');
    expect(page.container.textContent).toContain('No supported images were made smaller');
    expect(button(page.container, 'Download compressed PDF')).toBeDefined();
    await page.unmount();
  });

  it('updates both image controls together when a preset is chosen', async () => {
    const page = await render(<PdfCompressorTool />);
    await chooseFile(page);
    await act(async () => button(page.container, 'Max savings').click());

    const inputs = [...page.container.querySelectorAll<HTMLInputElement>('input[type="range"]')];
    expect(inputs.map((input) => input.value)).toEqual(['40', '1000']);
    expect(button(page.container, 'Max savings').getAttribute('aria-pressed')).toBe('true');
    await page.unmount();
  });

  it('marks manually adjusted settings as custom and clears a previous result', async () => {
    pdf.compressPdf.mockResolvedValue({
      bytes: new Uint8Array(1024),
      pageCount: 1,
      compression: { imagesCompressed: 1, imagesSkipped: 0, imageBytesSaved: 3072 },
    });
    const page = await render(<PdfCompressorTool />);
    await chooseFile(page);
    await act(async () => button(page.container, 'Compress PDF').click());
    expect(page.container.querySelector('.result')).not.toBeNull();

    const quality = page.container.querySelector<HTMLInputElement>('input[type="range"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(quality, '60');
      quality.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(quality.value).toBe('60');
    expect(page.container.querySelector('.result')).toBeNull();
    expect([...page.container.querySelectorAll('.segmented__option')].map((item) => item.getAttribute('aria-pressed')))
      .toEqual(['false', 'false', 'false']);
    await page.unmount();
  });
});
