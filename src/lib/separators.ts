/**
 * The decimal and grouping separators every number on screen is written with.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly. The root layout reads
 * the device's separators once at startup and sets them here with {@link setNumberSeparators}; until
 * then, and wherever they can't be read, numbers use `.` for decimals and `,` for grouping.
 * Only the separators change: digits, signs, `%` and words stay as they are.
 */

/** The two characters a number is written with: `5,890.61` has grouping `,` and decimal `.`. */
export type NumberSeparators = { readonly decimal: string; readonly grouping: string };

/** `.` for decimals and `,` for grouping, as in `5,890.61`. */
export const DEFAULT_SEPARATORS: NumberSeparators = Object.freeze({ decimal: '.', grouping: ',' });

let current: NumberSeparators = DEFAULT_SEPARATORS;

/** The separators numbers are written with now: the device's once set, else {@link DEFAULT_SEPARATORS}. */
export function numberSeparators(): NumberSeparators {
  return current;
}

/**
 * Sets the separators every formatter uses by default. The root layout calls this once at startup
 * with what {@link separatorsFromLocales} read from the device.
 */
export function setNumberSeparators(separators: NumberSeparators): void {
  current = separators;
}

/**
 * Whether `text` can serve as a separator: one or two characters that are not digits (in any
 * script), letters, signs or `%`, so a localized number can never be misread.
 */
function isSeparator(text: unknown): text is string {
  return typeof text === 'string' && /^[^\p{Nd}\p{L}+\-−%]{1,2}$/u.test(text);
}

/** What `expo-localization`'s `getLocales()` gives for each locale; only the separators are read. */
export type LocaleSeparators = {
  decimalSeparator?: string | null;
  digitGroupingSeparator?: string | null;
};

/**
 * The separators of the device's first locale (on iOS, the region settings, so English with a Turkish
 * region gives `,` and `.`). {@link DEFAULT_SEPARATORS} when there is no locale, either separator is
 * missing or unusable (empty, a digit, a letter, a sign), or the two are the same.
 */
export function separatorsFromLocales(locales: readonly LocaleSeparators[] | null | undefined): NumberSeparators {
  const first = locales?.[0];
  const decimal = first?.decimalSeparator;
  const grouping = first?.digitGroupingSeparator;
  if (!isSeparator(decimal) || decimal.trim() === '' || !isSeparator(grouping) || decimal === grouping) {
    return DEFAULT_SEPARATORS;
  }
  if (decimal === DEFAULT_SEPARATORS.decimal && grouping === DEFAULT_SEPARATORS.grouping) return DEFAULT_SEPARATORS;
  return Object.freeze({ decimal, grouping });
}

/**
 * Rewrites a number written with `.` for decimals and `,` for grouping (as `Intl.NumberFormat('en-US')`
 * writes it) with `separators`: `localizeNumber('5,890.61', { decimal: ',', grouping: '.' })` →
 * "5.890,61". Every other character is kept, so no digit changes.
 */
export function localizeNumber(text: string, separators: NumberSeparators = current): string {
  if (separators.decimal === '.' && separators.grouping === ',') return text;
  return text.replace(/[.,]/g, (c) => (c === '.' ? separators.decimal : separators.grouping));
}
