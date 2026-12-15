import { WalletError } from '../common/errors';

/**
 * Money inside the domain is an integer number of minor units (cents) held in a bigint.
 * No floating point is involved anywhere: amounts arrive as strings, are parsed here, and go to
 * PostgreSQL as NUMERIC(18,2) text.
 */
export type Cents = bigint;

/** 999,999,999,999.99: the largest amount a single operation may carry. */
export const MAX_AMOUNT: Cents = 99_999_999_999_999n;

const AMOUNT_PATTERN = /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/;
const DB_PATTERN = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;

/** Parses a user-supplied amount such as "80" or "80.50". Positive, at most two decimals. */
export function parseAmount(input: unknown): Cents {
  if (typeof input !== 'string' || !AMOUNT_PATTERN.test(input)) {
    throw new WalletError(
      'INVALID_AMOUNT',
      'Amount must be a decimal string with at most two fraction digits, for example "80.50".',
    );
  }
  const [whole, fraction = ''] = input.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents <= 0n) throw new WalletError('INVALID_AMOUNT', 'Amount must be greater than zero.');
  if (cents > MAX_AMOUNT) throw new WalletError('INVALID_AMOUNT', 'Amount is above the allowed maximum.');
  return cents;
}

/** Reads a NUMERIC value that PostgreSQL returned as text ("100.00", "0", "-5.5"). */
export function fromDecimalText(text: string): Cents {
  const match = DB_PATTERN.exec(text);
  if (!match) throw new Error(`Unexpected numeric value from the database: ${text}`);
  const [, sign, whole, fraction = ''] = match;
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return sign === '-' ? -cents : cents;
}

/** Always two decimals: 8000n -> "80.00", -5n -> "-0.05". */
export function formatCents(cents: Cents): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const whole = abs / 100n;
  const fraction = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}
