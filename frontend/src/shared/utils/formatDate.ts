/**
 * Date patterns as `$time`, the Clock widget and `$recipe`'s `savedAt` write
 * them: `YYYY-MM-DD HH:mm:ss`, day and month names (`dddd`, `ddd`, `MMMM`,
 * `MMM`) in the operator's language, and `[text]` for literal text. `ISO` is
 * the timestamp as `toISOString` writes it.
 */

/**
 * `language` as a locale Intl accepts, or undefined — which Intl reads as the
 * browser's — when it is not one. A project's language codes are free text.
 */
export function intlLocale(language?: string): string | undefined {
  try {
    return language ? Intl.getCanonicalLocales(language)[0] : undefined;
  } catch {
    return undefined;
  }
}

/** A date pattern's tokens, longest first; `[text]` is literal text. */
const DATE_TOKEN_RE = /\[[^\]]*\]|YYYY|MMMM|MMM|MM|dddd|ddd|DD|HH|mm|ss/g;

const DATE_NAMES: Record<string, Intl.DateTimeFormatOptions> = {
  MMMM: { month: 'long' },
  MMM: { month: 'short' },
  dddd: { weekday: 'long' },
  ddd: { weekday: 'short' },
};

/** `date` written by `pattern`; names in `language` (English without one), in `timezone` or local time. */
export function formatDate(
  date: Date,
  pattern: string,
  language?: string,
  timezone?: string,
): string {
  if (pattern === 'ISO') {
    return date.toISOString();
  }

  const parts = getDateParts(date, timezone);
  const numbers: Record<string, string> = {
    YYYY: parts.year,
    MM: parts.month,
    DD: parts.day,
    HH: parts.hour,
    mm: parts.minute,
    ss: parts.second,
  };
  return pattern.replace(DATE_TOKEN_RE, (token) =>
    token.startsWith('[')
      ? token.slice(1, -1)
      : (numbers[token] ?? dateName(date, DATE_NAMES[token], language, timezone)),
  );
}

/** A day or month name in `language`. */
function dateName(
  date: Date,
  options: Intl.DateTimeFormatOptions,
  language?: string,
  timezone?: string,
): string {
  const locale = intlLocale(language) ?? 'en';
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: timezone }).format(date);
  } catch {
    // A time zone Intl does not know: local time.
    return new Intl.DateTimeFormat(locale, options).format(date);
  }
}

function getDateParts(
  date: Date,
  timezone?: string,
): {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
} {
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const tokenMap = new Map<string, string>();
    for (const p of formatter.formatToParts(date)) {
      tokenMap.set(p.type, p.value);
    }
    return {
      year: tokenMap.get('year') ?? '0000',
      month: tokenMap.get('month') ?? '01',
      day: tokenMap.get('day') ?? '01',
      hour: tokenMap.get('hour') ?? '00',
      minute: tokenMap.get('minute') ?? '00',
      second: tokenMap.get('second') ?? '00',
    };
  } catch {
    const fallback = new Date(date.getTime());
    return {
      year: String(fallback.getFullYear()),
      month: String(fallback.getMonth() + 1).padStart(2, '0'),
      day: String(fallback.getDate()).padStart(2, '0'),
      hour: String(fallback.getHours()).padStart(2, '0'),
      minute: String(fallback.getMinutes()).padStart(2, '0'),
      second: String(fallback.getSeconds()).padStart(2, '0'),
    };
  }
}
