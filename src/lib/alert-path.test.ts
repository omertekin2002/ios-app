import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { ContractAlert, SpotAlert } from '../data/market/alerts.ts';
import { alertPathOf, isAlertPath, MAX_SEGMENT_LENGTH } from './alert-path.ts';

const CONTRACT: ContractAlert = {
  kind: 'contract-yield',
  market: 'USDTRY',
  symbol: 'USDTRYZ2026',
  direction: 'above',
  threshold: 35,
  state: null,
};

const SPOT: SpotAlert = { kind: 'spot-price', market: 'EURTRY', direction: 'below', threshold: 50, state: null };

test('a contract alert opens its contract screen, a spot alert its spot screen', () => {
  assert.equal(alertPathOf(CONTRACT), '/contract/USDTRY/USDTRYZ2026');
  assert.equal(alertPathOf(SPOT), '/spot/EURTRY');
  assert.ok(isAlertPath(alertPathOf(CONTRACT)));
  assert.ok(isAlertPath(alertPathOf(SPOT)));
});

test('segments are URL-encoded, and an encoded segment is refused when tapped', () => {
  const path = alertPathOf({ ...CONTRACT, symbol: 'USD/TRY Z26' });
  assert.equal(path, '/contract/USDTRY/USD%2FTRY%20Z26');
  assert.equal(isAlertPath(path), false);
  assert.equal(alertPathOf({ ...SPOT, market: 'A?B' }), '/spot/A%3FB');
  assert.equal(isAlertPath('/spot/A%3FB'), false);
});

test('accepts the two shapes with letters, digits, dots, underscores and dashes', () => {
  for (const path of [
    '/contract/USDTRY/USDTRYZ2026',
    '/contract/usdtry/F_USDTRY1226',
    '/contract/A/B',
    '/contract/X.Y/a-b_c.1',
    '/spot/USDTRY',
    '/spot/.hidden',
    `/spot/${'A'.repeat(MAX_SEGMENT_LENGTH)}`,
    `/contract/${'A'.repeat(MAX_SEGMENT_LENGTH)}/${'9'.repeat(MAX_SEGMENT_LENGTH)}`,
  ]) {
    assert.equal(isAlertPath(path), true, path);
  }
});

test('refuses everything else', () => {
  for (const value of [
    '',
    '/',
    'contract/USDTRY/USDTRYZ2026',
    '/contract',
    '/contract/',
    '/contract/USDTRY',
    '/contract/USDTRY/',
    '/contract//USDTRYZ2026',
    '/contract/USDTRY/USDTRYZ2026/extra',
    '/contract/USDTRY/USDTRYZ2026/',
    '/spot',
    '/spot/',
    '/spot/USDTRY/extra',
    '/spot/USDTRY/',
    '//spot/USDTRY',
    '/fund/AAL',
    '/funds',
    '/Contract/USDTRY/USDTRYZ2026',
    '/SPOT/USDTRY',
    '/spot/..',
    '/spot/.',
    '/contract/../USDTRYZ2026',
    '/contract/USDTRY/..',
    '/spot/USD TRY',
    '/spot/USD%2FTRY',
    '/spot/USD\\TRY',
    '/spot/USDTRY?x=1',
    '/spot/USDTRY#top',
    '/spot/USDTRŸ',
    '/spot/USDTRY\n',
    `/spot/${'A'.repeat(MAX_SEGMENT_LENGTH + 1)}`,
    `/contract/USDTRY/${'A'.repeat(MAX_SEGMENT_LENGTH + 1)}`,
    'vade://spot/USDTRY',
    'https://example.com/spot/USDTRY',
  ]) {
    assert.equal(isAlertPath(value), false, JSON.stringify(value));
  }
  for (const value of [undefined, null, 1, true, {}, ['/spot/USDTRY'], { path: '/spot/USDTRY' }]) {
    assert.equal(isAlertPath(value), false, String(value));
  }
});

test('the Swift check names the same key, shapes and segment rule', () => {
  const swift = readFileSync(
    new URL('../../modules/vade-native/ios/VadeNotifications.swift', import.meta.url),
    'utf8',
  );
  assert.match(swift, /static let pathKey = "vade\.path"/);
  assert.match(swift, /case "contract":\s*expected = 2/);
  assert.match(swift, /case "spot":\s*expected = 1/);
  assert.match(swift, new RegExp(`maxSegmentLength = ${MAX_SEGMENT_LENGTH}\\b`));
});
