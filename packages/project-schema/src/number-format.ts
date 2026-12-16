import { z } from 'zod';

/**
 * Locale number formatting for templates that print numbers (#382, ahead of
 * the shared formatting helper in #431). Numbers are formatted once, when the
 * scene is built, with `Intl.NumberFormat` in Node (full ICU), never in the
 * page, so a render does not depend on the browser's locale data.
 */

/** A BCP 47 language tag that `Intl.NumberFormat` accepts, e.g. `en-US`, `de-DE`, `hi-IN`, `ar-EG`. */
export const numberLocale = z
  .string()
  .min(2)
  .max(35)
  .refine(
    (s) => {
      try {
        return Intl.getCanonicalLocales(s).length === 1;
      } catch {
        return false;
      }
    },
    { message: 'must be a BCP 47 language tag such as en-US, de-DE or hi-IN' }
  );

export const DEFAULT_NUMBER_LOCALE = 'en-US';

/** `value` with exactly `decimals` fraction digits, grouped the way `locale` groups numbers. */
export function formatNumber(value: number, decimals: number, locale = DEFAULT_NUMBER_LOCALE): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: true }).format(value);
}

/** The ten digit glyphs `locale` writes (Latin 0-9 for most, Arabic-Indic for `ar-EG`, ...), 0 first. */
export function localeDigits(locale = DEFAULT_NUMBER_LOCALE): string[] {
  const f = new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 0 });
  return Array.from({ length: 10 }, (_, d) => f.format(d));
}
