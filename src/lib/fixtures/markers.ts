/**
 * Inert markers: the only "active" content this generator will ever produce.
 *
 * Every string here is a *diagnostic*, not a gadget. The rules a marker must
 * satisfy — and that `assertSafeContent` plus the safety test enforce:
 *
 *  - it can only ever reveal that it ran (a canary value), never read a file,
 *    run a command, touch a credential or persist anything;
 *  - anything network-shaped points at `*.invalid`, a TLD that by RFC 2606
 *    can never resolve, so a parser that fetches it fails closed;
 *  - nothing is obfuscated — the marker text is plain, readable, greppable.
 */

/** The canary every marker echoes. Stable so evidence can be searched for it. */
export const CANARY = 'ZEROUPLOAD-CANARY-7f3a9c';

/** Bumped when the acknowledgement wording or marker set changes materially. */
export const ACKNOWLEDGEMENT_VERSION = 'authorized-testing/v1';

/* ------------------------------ text markers ----------------------------- */

export function canaryLine(context: string): string {
  return `${context}: ${CANARY}`;
}

/* --------------------------- active diagnostics -------------------------- */

/**
 * HTML: sets one variable. Executes only if the file is served from an origin
 * that runs its scripts — which is exactly the finding being tested for. No
 * network, no storage, no DOM changes beyond the assignment.
 */
export function htmlActiveMarker(): string {
  return `<script>\n  /* ZeroUpload inert marker — diagnostics only. */\n  window.__ZEROUPLOAD_CANARY = '${CANARY}';\n</script>`;
}

/** SVG: the same assignment, inside the SVG document. */
export function svgActiveMarker(): string {
  return `<script type="text/javascript">\n  /* ZeroUpload inert marker — diagnostics only. */\n  window.__ZEROUPLOAD_CANARY = '${CANARY}';\n</script>`;
}

/**
 * PDF: an OpenAction that alerts a canary when the document opens.
 *
 * This is a *viewer* diagnostic — desktop Adobe Reader and some PDF.js builds
 * run it, browsers' built-in viewers usually do not. It proves JavaScript
 * execution in the viewer, not universal XSS; the UI says so.
 */
export function pdfActiveJs(): string {
  return `app.alert('ZeroUpload inert marker: ${CANARY}');`;
}

/**
 * XML: an external entity pointing at a permanently non-resolving host.
 *
 * A vulnerable parser will attempt the fetch and fail (the `.invalid` TLD can
 * never resolve); a secure parser rejects the DOCTYPE outright. Either outcome
 * is the diagnostic. There is deliberately no `file://` form — this fixture
 * cannot read local files by construction.
 */
export function xmlActiveEntity(): string {
  return `<!DOCTYPE canary [\n  <!ENTITY xxe SYSTEM "http://zeroupload-canary.invalid/xxe-probe">\n]>`;
}

/**
 * Spreadsheet formula prefixes (OWASP CSV-injection probes) using only
 * arithmetic — the canonical `= + - @` triggers, evaluated to a number.
 * No `cmd`, no DDE, no hyperlinks: the cell proves evaluation, nothing more.
 */
export function csvActiveRows(): string[] {
  return ['=2+2', '+1+1', '-1+1', '@1+1'];
}

/* --------------------------- script-label markers ------------------------ */
/**
 * Script-label templates: files *named* `.php`/`.asp`/`.jsp`/`.cgi` that only
 * print the canary if the server executes them. The absence of any execution
 * primitive is the point — these detect a server that parses the extension,
 * they cannot harm it.
 */
export const PHP_MARKER = `<?php echo 'ZeroUpload inert marker: ${CANARY}'; ?>\n`;

export const ASP_MARKER = `<% Response.Write("ZeroUpload inert marker: ${CANARY}") %>\n`;

export const JSP_MARKER = `<%= "ZeroUpload inert marker: ${CANARY}" %>\n`;

export const CGI_MARKER = `#!/usr/bin/perl
print "Content-Type: text/plain\\n\\nZeroUpload inert marker: ${CANARY}\\n";
`;

/**
 * The EICAR standard anti-virus test file — exactly 68 bytes, verbatim from
 * the EICAR specification. It is not malware; it is a string antivirus products
 * deliberately detect so deployments can be checked.
 *
 * It is opt-in (`FixturePlan.eicarOptIn`) because on the tester's *own* machine
 * it can trigger a quarantine action, and that surprise needs consent.
 */
export const EICAR_STRING =
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

/** Byte-exact EICAR file contents (no trailing newline — the standard is 68 bytes). */
export function eicarBytes(): Uint8Array {
  return new TextEncoder().encode(EICAR_STRING);
}
