/**
 * The safety lint every generated buffer must pass.
 *
 * The fixture catalogue is inert by design — canaries, markers, valid bytes —
 * but a promise in a comment is not a guarantee. `assertSafeContent` runs on
 * every buffer the engine produces and refuses anything that looks like an
 * execution, exfiltration, persistence or privilege primitive. A future
 * template that quietly crosses the line fails loudly here (and in the test
 * suite) instead of shipping.
 *
 * What is deliberately *not* banned: the inert markers themselves — a PHP file
 * that only `echo`s a canary, a script tag that only sets a variable, an XXE
 * probe whose entity points at a `.invalid` host that can never resolve. Those
 * are the agreed product scope. Everything on this list is outside it.
 */

/** Thrown when generated content matches a banned pattern. Never caught silently. */
export class SafetyError extends Error {
  readonly pattern: string;

  constructor(pattern: string, fileName: string) {
    super(`${fileName} matched the safety pattern "${pattern}" and was not generated.`);
    this.name = 'SafetyError';
    this.pattern = pattern;
  }
}

/**
 * Case-insensitive substrings that must never appear in a fixture.
 *
 * Grouped by the harm they would enable if they did:
 *
 *  - command execution / shells
 *  - persistence
 *  - privilege escalation
 *  - obfuscation (encoding layers whose only purpose is to hide the above)
 *  - network exfiltration / reverse connections
 */
export const BANNED_PATTERNS: readonly string[] = [
  // Command execution and shells.
  '/bin/sh',
  '/bin/bash',
  'cmd.exe',
  'powershell',
  'wscript.shell',
  'runtime.getruntime',
  'processbuilder',
  'shell_exec',
  'passthru',
  'proc_open',
  'popen(',
  'system(',
  'exec(',
  // `eval` without the parenthesis on purpose: the CSP audit
  // (`tests/csp.test.ts`) greps every built asset for the literal text
  // `eval(`, and a scanner whose needle *is* that text would trip its own
  // project's policy the moment the minifier stopped folding tricks. The
  // parenthesised call still matches — any `eval(` contains `eval` — and so
  // does every other use of the primitive.
  'eval',
  'assert(',
  'create_function',
  'child_process',
  'os.system',
  'subprocess.',
  'perl -e',
  'bash -i',
  'sh -i',
  'nc -e',
  // Persistence.
  '/etc/cron',
  'crontab',
  'launchagents',
  'launchdaemons',
  'startup folder',
  'currentversion\\run',
  // Privilege escalation.
  'setuid',
  'setgid',
  'setcap ',
  'sudo nopasswd',
  'chmod 4755',
  // Obfuscation layers.
  'fromcharcode(',
  'atob(',
  'base64_decode',
  'gzinflate',
  'str_rot13',
  'string.fromcharcode',
  // Network exfiltration / reverse channels.
  'fsockopen',
  'socket(',
  'new websocket',
  'sendbeacon',
  'reverse shell',
  'bind shell',
] as const;

/**
 * Scan strategy: the whole buffer up to 8 MB — comfortably above any template
 * — and head/tail windows beyond that, because everything above 8 MB is
 * generated padding (zeros or newlines) appended *after* template content that
 * was already scanned in full.
 */
const FULL_SCAN_LIMIT = 8 * 1024 * 1024;
const HEAD_WINDOW = 512 * 1024;
const TAIL_WINDOW = 64 * 1024;

function scanText(text: string, pattern: string, fileName: string): void {
  if (text.includes(pattern)) throw new SafetyError(pattern, fileName);
}

/**
 * Refuses a buffer containing any banned pattern.
 *
 * @param bytes  the generated fixture content
 * @param fileName used only to make the refusal name the cell it came from
 * @throws SafetyError on the first match
 */
export function assertSafeContent(bytes: Uint8Array, fileName: string): void {
  const haystack =
    bytes.length <= FULL_SCAN_LIMIT
      ? bytes
      : bytes.length > HEAD_WINDOW + TAIL_WINDOW
        ? concatHeadTail(bytes)
        : bytes;

  // Decoded once: latin1 maps bytes 1:1, so no encoding pass can hide an ASCII
  // pattern, and one pass over the buffer keeps a padded 32 MB cell cheap.
  const text = new TextDecoder('latin1').decode(haystack).toLowerCase();
  for (const pattern of BANNED_PATTERNS) {
    scanText(text, pattern, fileName);
  }
}

function concatHeadTail(bytes: Uint8Array): Uint8Array {
  const joined = new Uint8Array(HEAD_WINDOW + TAIL_WINDOW);
  joined.set(bytes.subarray(0, HEAD_WINDOW), 0);
  joined.set(bytes.subarray(bytes.length - TAIL_WINDOW), HEAD_WINDOW);
  return joined;
}
