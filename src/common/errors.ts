export type WalletErrorCode =
  | 'INVALID_AMOUNT'
  | 'INVALID_ID'
  | 'INVALID_IDEMPOTENCY_KEY'
  | 'ACCOUNT_NOT_FOUND'
  | 'INSUFFICIENT_FUNDS'
  | 'CURRENCY_MISMATCH'
  | 'SAME_ACCOUNT'
  | 'IDEMPOTENCY_CONFLICT'
  | 'BALANCE_LIMIT_EXCEEDED'
  | 'INVALID_STATE'
  | 'READ_ONLY_MODE';

/**
 * Expected, user-facing failure. The GraphQL layer turns it into an error whose `extensions.code`
 * is `code`; anything else is reported as an internal error without details.
 */
export class WalletError extends Error {
  constructor(
    readonly code: WalletErrorCode,
    message: string,
    readonly details: Record<string, string | number> = {},
  ) {
    super(message);
    this.name = 'WalletError';
  }
}
