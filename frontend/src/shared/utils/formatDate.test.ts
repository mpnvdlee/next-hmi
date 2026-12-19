import { describe, expect, it } from 'vitest';
import { formatDate, intlLocale } from './formatDate';

describe('intlLocale', () => {
  it('passes a locale tag through and turns free text into the browser default', () => {
    expect(intlLocale('nl-NL')).toBe('nl-NL');
    expect(intlLocale('Nederlands (NL)')).toBeUndefined();
    expect(intlLocale('')).toBeUndefined();
  });
});

describe('formatDate', () => {
  const date = new Date(2026, 2, 5, 7, 8, 9);

  it('writes numbers, names in the language and literal text', () => {
    expect(formatDate(date, 'DD-MM-YYYY HH:mm:ss')).toBe('05-03-2026 07:08:09');
    expect(formatDate(date, 'dddd D MMMM', 'nl-NL')).toBe('donderdag D maart');
    expect(formatDate(date, '[Shift] MMM', 'not a locale')).toBe('Shift Mar');
  });
});
