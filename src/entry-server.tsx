import { StrictMode } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { PassThrough } from 'node:stream';
import { MemoryRouter } from 'react-router-dom';
import { App } from './App';
import { ToastProvider } from './hooks/useToast';
import { StaticRenderContext } from './seo/static';
import { prerenderRoutes, REDIRECT_ROUTES } from './seo/routes';
import { headTags } from './seo/document';
import { jsonLdScript, structuredDataFor } from './seo/structuredData';

/** Everything `scripts/prerender.mjs` needs from the build. */
export { prerenderRoutes, REDIRECT_ROUTES, headTags, jsonLdScript, structuredDataFor };

/**
 * Build-time entry point.
 *
 * `scripts/prerender.mjs` imports this bundle once and asks it for the HTML of
 * every route. There is no server at runtime: the output is plain files, and the
 * app in the visitor's browser is the only thing that ever executes.
 */
/**
 * Renders one route to HTML. Links come out root-absolute (`/tools/…`);
 * `scripts/prerender.mjs` adds the deploy prefix when the site lives in a
 * subdirectory, which is what the browser router does at runtime too.
 *
 * This streams with `onAllReady` rather than calling `renderToString`, and the
 * difference is not cosmetic: `renderToString` cannot wait on a Suspense
 * boundary. When it meets one it *aborts* the boundary, bakes its own error
 * message into the HTML (`data-msg="…renderToString which does not support
 * Suspense…"`), and every visitor then logs a hydration error while React
 * switches that subtree to client rendering. `/test-fixtures/` is lazy behind
 * the app-level Suspense, so it shipped as its own "Opening…" fallback until
 * this switched. `onAllReady` waits for every lazy route chunk and resolves
 * with a complete document — the same guarantee tool pages already had
 * through their static outer layout.
 *
 * A hung import would hang the build, so the promise also has a deadline; the
 * prerender script failing loudly beats it writing a half-site.
 */
export function renderRoute(path: string): Promise<string> {
  const element = (
    <StrictMode>
      <StaticRenderContext.Provider value={true}>
        <MemoryRouter initialEntries={[path]}>
          <ToastProvider>
            <App />
          </ToastProvider>
        </MemoryRouter>
      </StaticRenderContext.Provider>
    </StrictMode>
  );

  return new Promise((resolve, reject) => {
    let settled = false;
    const deadline = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`SSR timed out rendering ${path}`));
    }, 30_000);

    const { pipe } = renderToPipeableStream(element, {
      onAllReady() {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        const chunks: Buffer[] = [];
        const out = new PassThrough();
        out.on('data', (chunk) => chunks.push(chunk));
        out.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        pipe(out);
      },
      onError(error) {
        // Logged rather than fatal: React still completes the document via
        // onAllReady, and a silent failure would ship a broken page instead.
        console.error(`[ssr] ${path}:`, error);
      },
    });
  });
}
