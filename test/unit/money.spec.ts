import { WalletError } from '../../src/common/errors';
import { MAX_AMOUNT, formatCents, fromDecimalText, parseAmount } from '../../src/wallet/money';

describe('parseAmount', () => {
  it.each([
    ['80', 8000n],
    ['80.5', 8050n],
    ['80.50', 8050n],
    ['0.01', 1n],
    ['0.10', 10n],
    ['999999999999.99', MAX_AMOUNT],
  ])('parses %s', (input, expected) => {
    expect(parseAmount(input)).toBe(expected);
  });

  it.each([
    '0',
    '0.00',
    '-1',
    '1.234',
    '1,5',
    ' 1',
    '1 ',
    '1e3',
    '+1',
    '007',
    '5.',
    '.5',
    '',
    'NaN',
    '1000000000000.00',
  ])('rejects %j', (input) => {
    expect(() => parseAmount(input)).toThrow(WalletError);
  });

  it.each([10, 0.1, null, undefined, {}, [], true])('rejects the non-string %j', (input) => {
    expect(() => parseAmount(input)).toThrow(/decimal string/);
  });

  it('is exact where floating point is not: 0.1 + 0.2', () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(formatCents(parseAmount('0.1') + parseAmount('0.2'))).toBe('0.30');
  });
});

describe('formatCents and fromDecimalText', () => {
  it.each([
    [0n, '0.00'],
    [5n, '0.05'],
    [8000n, '80.00'],
    [-5n, '-0.05'],
    [-123456n, '-1234.56'],
    [MAX_AMOUNT, '999999999999.99'],
  ])('formats %s as %s', (cents, text) => {
    expect(formatCents(cents)).toBe(text);
  });

  it.each([
    ['100.00', 10000n],
    ['0', 0n],
    ['0.5', 50n],
    ['-5.25', -525n],
    ['9999999999999999.99', 999999999999999999n],
  ])('reads database text %s', (text, cents) => {
    expect(fromDecimalText(text)).toBe(cents);
  });

  it('round-trips', () => {
    for (const cents of [0n, 1n, 99n, 100n, 123456789n, 999999999999999999n]) {
      expect(fromDecimalText(formatCents(cents))).toBe(cents);
    }
  });

  it('refuses text that is not a NUMERIC', () => {
    expect(() => fromDecimalText('1e5')).toThrow();
  });
});
