import { unwrapResolverError } from '@apollo/server/errors';
import { GraphQLError, GraphQLFormattedError } from 'graphql';
import { WalletError } from '../common/errors';

/**
 * Domain errors become GraphQL errors with a stable machine-readable `extensions.code`
 * (INSUFFICIENT_FUNDS, IDEMPOTENCY_CONFLICT, ...). Unexpected errors are reported without internals.
 */
export function formatError(formatted: GraphQLFormattedError, error: unknown): GraphQLFormattedError {
  const original = unwrapResolverError(error);
  if (original instanceof WalletError) {
    return {
      message: original.message,
      path: formatted.path,
      extensions: { code: original.code, ...original.details },
    };
  }
  if (
    error instanceof GraphQLError &&
    error.extensions?.code &&
    error.extensions.code !== 'INTERNAL_SERVER_ERROR'
  ) {
    return {
      message: formatted.message,
      path: formatted.path,
      locations: formatted.locations,
      extensions: { code: error.extensions.code },
    };
  }
  return {
    message: 'Internal server error',
    path: formatted.path,
    extensions: { code: 'INTERNAL_SERVER_ERROR' },
  };
}
