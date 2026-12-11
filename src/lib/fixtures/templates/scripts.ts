/**
 * Script-label markers and EICAR.
 *
 * These templates exist to answer one question: does the target treat the
 * *extension* as executable? The content only ever echoes a canary. EICAR is
 * kept apart because it is the one fixture that security software reacts to —
 * it is generated only when the plan carries the explicit opt-in.
 */

import { ASP_MARKER, CGI_MARKER, EICAR_STRING, JSP_MARKER, PHP_MARKER, eicarBytes } from '../markers';

export function buildPhp(): Uint8Array {
  return new TextEncoder().encode(PHP_MARKER);
}

export function buildAsp(): Uint8Array {
  return new TextEncoder().encode(ASP_MARKER);
}

export function buildJsp(): Uint8Array {
  return new TextEncoder().encode(JSP_MARKER);
}

export function buildCgi(): Uint8Array {
  return new TextEncoder().encode(CGI_MARKER);
}

/** Byte-exact 68-byte EICAR string. Callers must have the opt-in. */
export function buildEicar(): Uint8Array {
  return eicarBytes();
}

/** Exported for tests: the constant must stay byte-exact. */
export const EICAR_EXPECTED_LENGTH = EICAR_STRING.length;
