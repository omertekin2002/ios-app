import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DEFAULT_SEPARATORS,
  localizeNumber,
  numberSeparators,
  separatorsFromLocales,
  setNumberSeparators,
} from './separators.ts';

const TR = { decimal: ',', grouping: '.' };

test('defaults to `.` for decimals and `,` for grouping until the device separators are set', () => {
  assert.deepEqual(numberSeparators(), { decimal: '.', grouping: ',' });
  assert.equal(numberSeparators(), DEFAULT_SEPARATORS);
  setNumberSeparators(TR);
  try {
    assert.deepEqual(numberSeparators(), TR);
    assert.equal(localizeNumber('5,890.61'), '5.890,61');
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
  assert.equal(localizeNumber('5,890.61'), '5,890.61');
});

test('localizeNumber swaps only the separators and keeps every other character', () => {
  assert.equal(localizeNumber('1,097,694,261.28', TR), '1.097.694.261,28');
  assert.equal(localizeNumber('-1,234.5', TR), '-1.234,5');
  assert.equal(localizeNumber('+1.50', TR), '+1,50');
  assert.equal(localizeNumber('0', TR), '0');
  assert.equal(localizeNumber('3.803447', TR), '3,803447');
  assert.equal(localizeNumber('1.5e-7', TR), '1,5e-7');
  assert.equal(localizeNumber('—', TR), '—');
  assert.equal(localizeNumber('1,234.5', { decimal: ',', grouping: ' ' }), '1 234,5');
  assert.equal(localizeNumber('1,097,694,261.28', DEFAULT_SEPARATORS), '1,097,694,261.28');
});

test('separatorsFromLocales reads the first locale', () => {
  // On iOS, expo-localization fills these from the region settings, e.g. English with a Turkish region.
  assert.deepEqual(
    separatorsFromLocales([
      { decimalSeparator: ',', digitGroupingSeparator: '.' },
      { decimalSeparator: '.', digitGroupingSeparator: ',' },
    ]),
    TR,
  );
  assert.equal(separatorsFromLocales([{ decimalSeparator: '.', digitGroupingSeparator: ',' }]), DEFAULT_SEPARATORS);
  // French and Swiss groupings: a narrow no-break space and an apostrophe.
  assert.deepEqual(separatorsFromLocales([{ decimalSeparator: ',', digitGroupingSeparator: ' ' }]), {
    decimal: ',',
    grouping: ' ',
  });
  assert.deepEqual(separatorsFromLocales([{ decimalSeparator: '.', digitGroupingSeparator: '’' }]), {
    decimal: '.',
    grouping: '’',
  });
});

test('separatorsFromLocales falls back to `.` and `,` when the separators cannot be used', () => {
  const unusable = [
    null,
    undefined,
    [],
    [{}],
    [{ decimalSeparator: null, digitGroupingSeparator: null }],
    [{ decimalSeparator: ',', digitGroupingSeparator: null }],
    [{ decimalSeparator: null, digitGroupingSeparator: '.' }],
    [{ decimalSeparator: '', digitGroupingSeparator: '.' }],
    [{ decimalSeparator: ',', digitGroupingSeparator: '' }],
    [{ decimalSeparator: ',', digitGroupingSeparator: ',' }],
    [{ decimalSeparator: ' ', digitGroupingSeparator: '.' }],
    // A digit (here Arabic-Indic one), a letter, a sign or a long string is never a separator.
    [{ decimalSeparator: '٫', digitGroupingSeparator: '١' }],
    [{ decimalSeparator: '1', digitGroupingSeparator: '.' }],
    [{ decimalSeparator: 'e', digitGroupingSeparator: '.' }],
    [{ decimalSeparator: ',', digitGroupingSeparator: '-' }],
    [{ decimalSeparator: '%', digitGroupingSeparator: '.' }],
    [{ decimalSeparator: ',', digitGroupingSeparator: '...' }],
  ];
  for (const locales of unusable) {
    assert.equal(separatorsFromLocales(locales), DEFAULT_SEPARATORS, JSON.stringify(locales));
  }
});
