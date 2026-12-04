import { describe, expect, it } from 'vitest';
import { sanitizeRedirect } from './sanitize-redirect';

describe('sanitizeRedirect', () => {
  it('keeps a same-origin path, search string included', () => {
    expect(sanitizeRedirect('/settings?section=security')).toBe('/settings?section=security');
    expect(sanitizeRedirect('/dashboard')).toBe('/dashboard');
  });

  it('drops an absolute URL', () => {
    expect(sanitizeRedirect('https://evil.example')).toBeUndefined();
    expect(sanitizeRedirect('http://evil.example/login')).toBeUndefined();
  });

  it('drops a protocol-relative URL', () => {
    expect(sanitizeRedirect('//evil.example')).toBeUndefined();
    expect(sanitizeRedirect('/\\evil.example')).toBeUndefined();
  });

  // Regression: `/\t/evil.example` passed, and a browser strips the tab and
  // reads `//evil.example`.
  it('drops a path holding a control character or DEL, which a browser strips', () => {
    for (const away of [
      '/\t/evil.example',
      '/\n/evil.example',
      '/\r/evil.example',
      '/\u0000x',
      '/\u007fx',
    ]) {
      expect(sanitizeRedirect(away)).toBeUndefined();
    }
  });

  it('drops a backslash anywhere in the path, which a browser reads as a slash', () => {
    expect(sanitizeRedirect('/a\\b')).toBeUndefined();
  });

  it('keeps an encoded control character, which stays inside the path', () => {
    expect(sanitizeRedirect('/docs/%09')).toBe('/docs/%09');
  });

  it('drops anything that is not a string path', () => {
    expect(sanitizeRedirect(undefined)).toBeUndefined();
    expect(sanitizeRedirect(42)).toBeUndefined();
    expect(sanitizeRedirect('settings')).toBeUndefined();
    expect(sanitizeRedirect('')).toBeUndefined();
  });
});
