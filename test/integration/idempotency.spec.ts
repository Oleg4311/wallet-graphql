import {
  DEPOSIT,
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
  pool,
  uniqueKey,
} from './helpers';

afterAll(() => pool.end());

const input = (accountId: number, amount: string, idempotencyKey: string) => ({
  input: { accountId: String(accountId), amount, idempotencyKey },
});

describe('idempotency keys', () => {
  it('a repeated request with the same key and data returns the original result and moves money once', async () => {
    const [accountId] = await createAccounts('USD');
    await fund(accountId, '100.00');
    const key = uniqueKey('replay');

    const first = await gql(REPLICA_1, WITHDRAW, input(accountId, '30.00', key));
    const second = await gql(REPLICA_2, WITHDRAW, input(accountId, '30.00', key)); // another replica, same key

    expect(first.errors).toBeUndefined();
    expect(first.data?.withdraw.replayed).toBe(false);
    expect(second.errors).toBeUndefined();
    expect(second.data?.withdraw.replayed).toBe(true);
    expect(second.data?.withdraw.transaction).toEqual(first.data?.withdraw.transaction);
    expect(await accountState(accountId)).toEqual({ balance: '70.00', held: '0.00' });
    expect(await countTransactions(accountId)).toBe(2);
  });

  it('treats "30" and "30.00" as the same data', async () => {
    const [accountId] = await createAccounts('USD');
    await fund(accountId, '100.00');
    const key = uniqueKey('spelling');
    const first = await gql(REPLICA_1, WITHDRAW, input(accountId, '30', key));
    const second = await gql(REPLICA_1, WITHDRAW, input(accountId, '30.00', key));
    expect(second.data?.withdraw.replayed).toBe(true);
    expect(second.data?.withdraw.transaction.id).toBe(first.data?.withdraw.transaction.id);
  });

  it('the same key sent concurrently to both replicas is applied exactly once', async () => {
    const [accountId] = await createAccounts('USD');
    await fund(accountId, '100.00');
    const key = uniqueKey('twin');

    const results = await Promise.all([
      gql(REPLICA_1, WITHDRAW, input(accountId, '40.00', key)),
      gql(REPLICA_2, WITHDRAW, input(accountId, '40.00', key)),
    ]);

    expect(results.filter((r) => r.errors)).toEqual([]);
    expect(results.map((r) => r.data?.withdraw.replayed).sort()).toEqual([false, true]);
    expect(results[0].data?.withdraw.transaction.id).toBe(results[1].data?.withdraw.transaction.id);
    expect(await accountState(accountId)).toEqual({ balance: '60.00', held: '0.00' });
  });

  it('the same key with a different amount is a conflict and changes nothing', async () => {
    const [accountId] = await createAccounts('USD');
    await fund(accountId, '100.00');
    const key = uniqueKey('conflict');
    await gql(REPLICA_1, WITHDRAW, input(accountId, '10.00', key));

    const conflicting = await gql(REPLICA_2, WITHDRAW, input(accountId, '11.00', key));

    expect(errorCode(conflicting)).toBe('IDEMPOTENCY_CONFLICT');
    expect(await accountState(accountId)).toEqual({ balance: '90.00', held: '0.00' });
  });

  it('the same key for a different operation or account is a conflict', async () => {
    const [a, b] = await createAccounts('USD', 'USD');
    await fund(a, '100.00');
    const key = uniqueKey('kind');
    await gql(REPLICA_1, WITHDRAW, input(a, '10.00', key));

    expect(errorCode(await gql(REPLICA_1, DEPOSIT, input(a, '10.00', key)))).toBe('IDEMPOTENCY_CONFLICT');
    expect(errorCode(await gql(REPLICA_1, WITHDRAW, input(b, '10.00', key)))).toBe('IDEMPOTENCY_CONFLICT');
    expect(
      errorCode(
        await gql(REPLICA_1, TRANSFER, {
          input: { fromAccountId: String(a), toAccountId: String(b), amount: '10.00', idempotencyKey: key },
        }),
      ),
    ).toBe('IDEMPOTENCY_CONFLICT');
    expect(await accountState(a)).toEqual({ balance: '90.00', held: '0.00' });
  });

  it('a rejected operation does not use up its key: the client can fund the account and retry', async () => {
    const [accountId] = await createAccounts('USD');
    const key = uniqueKey('retry');

    const rejected = await gql(REPLICA_1, WITHDRAW, input(accountId, '50.00', key));
    expect(errorCode(rejected)).toBe('INSUFFICIENT_FUNDS');
    const stored = await pool.query('SELECT 1 FROM idempotency_keys WHERE key = $1', [key]);
    expect(stored.rowCount).toBe(0);

    await fund(accountId, '80.00');
    const retried = await gql(REPLICA_2, WITHDRAW, input(accountId, '50.00', key));
    expect(retried.errors).toBeUndefined();
    expect(retried.data?.withdraw.replayed).toBe(false);
    expect(await accountState(accountId)).toEqual({ balance: '30.00', held: '0.00' });
  });
});
