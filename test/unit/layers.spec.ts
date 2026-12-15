import { GraphQLError } from 'graphql';
import { WalletError } from '../../src/common/errors';
import { AppConfig } from '../../src/config';
import { formatError } from '../../src/graphql/format-error';
import { WalletMutationResolver } from '../../src/graphql/wallet.resolvers';
import { WalletService } from '../../src/wallet/wallet.service';

describe('read-only mode', () => {
  it('rejects every mutation before it reaches the domain', () => {
    const calls: string[] = [];
    const wallet = new Proxy(
      {},
      { get: (_target, name) => () => calls.push(String(name)) },
    ) as unknown as WalletService;
    const config = { readOnly: true } as AppConfig;
    const resolver = new WalletMutationResolver(wallet, config);
    const input = { accountId: '1', amount: '1.00', idempotencyKey: 'k' };

    for (const call of [
      () => resolver.deposit(input),
      () => resolver.withdraw(input),
      () => resolver.transfer({ fromAccountId: '1', toAccountId: '2', amount: '1.00', idempotencyKey: 'k' }),
    ]) {
      expect(call).toThrow(expect.objectContaining({ code: 'READ_ONLY_MODE' }));
    }
    expect(calls).toEqual([]);
  });
});

describe('error formatting', () => {
  const formatted = { message: 'x', path: ['withdraw'] };

  it('exposes domain errors with a stable code and their details', () => {
    const error = new GraphQLError('wrapped', {
      path: ['withdraw'],
      originalError: new WalletError('INSUFFICIENT_FUNDS', 'Not enough', { available: '1.00' }),
    });
    expect(formatError(formatted, error)).toEqual({
      message: 'Not enough',
      path: ['withdraw'],
      extensions: { code: 'INSUFFICIENT_FUNDS', available: '1.00' },
    });
  });

  it('hides the details of unexpected errors', () => {
    const error = new GraphQLError('connect ECONNREFUSED 10.0.0.5:5432', {
      path: ['x'],
      originalError: new Error('connect ECONNREFUSED 10.0.0.5:5432'),
    });
    const result = formatError({ message: error.message, path: ['x'] }, error);
    expect(result.message).toBe('Internal server error');
    expect(JSON.stringify(result)).not.toContain('10.0.0.5');
  });
});
