/**
 * Accepts only a path on this origin.
 *
 * The value arrives in the URL, so anyone can put anything in it. A
 * protocol-relative (`//evil.example`) or absolute (`https://evil.example`)
 * value would send someone who just typed their password — or who is already
 * signed in and merely opened the link — to another site that looks like a
 * login screen. So anything that is not a single-slash path is dropped rather
 * than sanitised; a same-origin path keeps its search string.
 *
 * A browser also reads a backslash as a slash (`/\evil.example`) and strips
 * C0 control characters and DEL before it resolves a URL (`/\t/evil.example`
 * reads `//evil.example`), so a value holding either is dropped too.
 *
 * Shared by the login route (where the reader signs in and is sent on) and the
 * `_auth` layout (where an already-authenticated reader is sent on at once):
 * the two used to check different things, which is exactly how an open
 * redirect gets in.
 */
export function sanitizeRedirect(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (!value.startsWith('/') || value.startsWith('//')) return undefined;
  if (value.includes('\\') || CONTROL.test(value)) return undefined;
  return value;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are what it refuses
const CONTROL = /[\u0000-\u001f\u007f]/;
