import {
  GATEWAY,
  REPLICA_1,
  REPLICA_2,
  TRANSFER,
  WITHDRAW,
  accountState,
  countTransactions,
  createAccounts,
  errorCode,
  fund,
  gql,
  ledgerBalance,
  pool,
  uniqueKey,
} from './helpers';

afterAll(() => pool.end());

const withdraw = (url: string, accountId: number, amount: string) =>
  gql(url, WITHDRAW, { input: { accountId: String(accountId), amount, idempotencyKey: uniqueKey('w') } });

describe('concurrent withdrawals across two replicas', () => {
  it('both replicas are up and reachable through the gateway', async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 8; i++) {
      const response = await fetch(`${GATEWAY}/health`);
      seen.add(response.headers.get('x-replica-id') ?? '');
    }
    expect(seen).toEqual(new Set(['replica-1', 'replica-2']));
  });

  it.each([1, 2, 3, 4, 5, 6])(
    'round %i: two withdrawals of 80 from 100 -> exactly one passes, balance 20',
    async (round) => {
      const [accountId] = await createAccounts('USD');
      await fund(accountId, '100.00');
      // alternate which replica gets which request, so neither one is special
      const [first, second] = round % 2 ? [REPLICA_1, REPLICA_2] : [REPLICA_2, REPLICA_1];

      const results = await Promise.all([
        withdraw(first, accountId, '80.00'),
        withdraw(second, accountId, '80.00'),
      ]);

      expect(new Set(results.map((r) => r.replica))).toEqual(new Set(['replica-1', 'replica-2']));
      const accepted = results.filter((r) => !r.errors);
      const rejected = results.filter((r) => r.errors);
      expect(accepted).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(errorCode(rejected[0])).toBe('INSUFFICIENT_FUNDS');
      expect(rejected[0].errors?.[0].extensions).toMatchObject({ available: '20.00', requested: '80.00' });

      expect(await accountState(accountId)).toEqual({ balance: '20.00', held: '0.00' });
      expect(await ledgerBalance(accountId)).toBe('20.00');
      expect(await countTransactions(accountId)).toBe(2); // the deposit and the one accepted withdrawal
    },
  );

  it('20 withdrawals of 10 spread over both replicas from 100 -> exactly 10 pass, balance 0', async () => {
    const [accountId] = await createAccounts('USD');
    await fund(accountId, '100.00');

    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => withdraw(i % 2 ? REPLICA_1 : REPLICA_2, accountId, '10.00')),
    );

    expect(results.filter((r) => !r.errors)).toHaveLength(10);
    expect(results.filter((r) => errorCode(r) === 'INSUFFICIENT_FUNDS')).toHaveLength(10);
    expect(await accountState(accountId)).toEqual({ balance: '0.00', held: '0.00' });
    expect(await ledgerBalance(accountId)).toBe('0.00');
  });

  it('transfers in opposite directions at the same time neither deadlock nor lose money', async () => {
    const [a, b] = await createAccounts('USD', 'USD');
    await fund(a, '500.00');
    await fund(b, '500.00');
    const transfer = (url: string, from: number, to: number) =>
      gql(url, TRANSFER, {
        input: {
          fromAccountId: String(from),
          toAccountId: String(to),
          amount: '7.00',
          idempotencyKey: uniqueKey('t'),
        },
      });

    const results = await Promise.all(
      Array.from({ length: 24 }, (_, i) => (i % 2 ? transfer(REPLICA_1, a, b) : transfer(REPLICA_2, b, a))),
    );

    expect(results.filter((r) => r.errors)).toEqual([]);
    expect(await accountState(a)).toEqual({ balance: '500.00', held: '0.00' }); // 12 out, 12 in
    expect(await accountState(b)).toEqual({ balance: '500.00', held: '0.00' });
    expect(await ledgerBalance(a)).toBe('500.00');
  });
});
