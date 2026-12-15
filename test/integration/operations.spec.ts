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
  ledgerBalance,
  pool,
  uniqueKey,
} from './helpers';

afterAll(() => pool.end());

const move = (from: number, to: number, amount: string, key = uniqueKey('t')) => ({
  input: { fromAccountId: String(from), toAccountId: String(to), amount, idempotencyKey: key },
});
const single = (accountId: number | string, amount: string, key = uniqueKey('s')) => ({
  input: { accountId: String(accountId), amount, idempotencyKey: key },
});

describe('deposit, withdraw and transfer', () => {
  it('moves exact amounts with no floating point drift', async () => {
    const [a, b] = await createAccounts('USD', 'USD');
    for (let i = 0; i < 10; i++) await gql(REPLICA_1, DEPOSIT, single(a, '0.10')); // ten dimes: 1.00 exactly
    await gql(REPLICA_2, DEPOSIT, single(a, '0.20'));
    const sent = await gql(REPLICA_1, TRANSFER, move(a, b, '0.30'));
    expect(sent.data?.transfer.transaction).toMatchObject({
      type: 'TRANSFER',
      status: 'COMPLETED',
      amount: '0.30',
      currency: 'USD',
    });
    expect(await accountState(a)).toEqual({ balance: '0.90', held: '0.00' });
    expect(await accountState(b)).toEqual({ balance: '0.30', held: '0.00' });
    expect(await ledgerBalance(a)).toBe('0.90');
  });

  it('refuses a transfer between currencies', async () => {
    const [usd, eur] = await createAccounts('USD', 'EUR');
    await fund(usd, '50.00');
    const result = await gql(REPLICA_1, TRANSFER, move(usd, eur, '10.00'));
    expect(errorCode(result)).toBe('CURRENCY_MISMATCH');
    expect(await accountState(usd)).toEqual({ balance: '50.00', held: '0.00' });
  });

  it('refuses a transfer to the same account', async () => {
    const [a] = await createAccounts('USD');
    await fund(a, '50.00');
    expect(errorCode(await gql(REPLICA_1, TRANSFER, move(a, a, '10.00')))).toBe('SAME_ACCOUNT');
  });

  it('refuses unknown accounts', async () => {
    const [a] = await createAccounts('USD');
    await fund(a, '50.00');
    expect(errorCode(await gql(REPLICA_1, WITHDRAW, single(2_000_000_000, '1.00')))).toBe(
      'ACCOUNT_NOT_FOUND',
    );
    expect(errorCode(await gql(REPLICA_1, TRANSFER, move(a, 2_000_000_000, '1.00')))).toBe(
      'ACCOUNT_NOT_FOUND',
    );
  });

  it('refuses a withdrawal above the balance and reports what is available', async () => {
    const [a] = await createAccounts('USD');
    await fund(a, '10.00');
    const result = await gql(REPLICA_1, WITHDRAW, single(a, '10.01'));
    expect(errorCode(result)).toBe('INSUFFICIENT_FUNDS');
    expect(result.errors?.[0].extensions).toMatchObject({
      available: '10.00',
      balance: '10.00',
      held: '0.00',
      requested: '10.01',
    });
  });

  it('available = balance - held: money on hold cannot be spent, although the balance still shows it', async () => {
    const [a, b] = await createAccounts('USD', 'USD');
    await fund(a, '100.00');
    await pool.query('UPDATE accounts SET held = 60 WHERE id = $1', [a]);
    await pool.query(
      `INSERT INTO transactions (type, status, amount, account_from_id) VALUES ('WITHDRAWAL', 'HELD', 60, $1)`,
      [a],
    );

    const tooMuch = await gql(REPLICA_1, WITHDRAW, single(a, '50.00')); // 50 <= balance 100, but available is 40
    expect(errorCode(tooMuch)).toBe('INSUFFICIENT_FUNDS');
    expect(tooMuch.errors?.[0].extensions).toMatchObject({
      balance: '100.00',
      held: '60.00',
      available: '40.00',
    });
    expect(errorCode(await gql(REPLICA_1, TRANSFER, move(a, b, '50.00')))).toBe('INSUFFICIENT_FUNDS');

    const fine = await gql(REPLICA_1, WITHDRAW, single(a, '40.00'));
    expect(fine.errors).toBeUndefined();
    expect(await accountState(a)).toEqual({ balance: '60.00', held: '60.00' });
  });

  it('rolls the whole transfer back when the credit side fails', async () => {
    const [source, target] = await createAccounts('USD', 'USD');
    await fund(source, '100.00');
    // the destination is 1.00 below the largest value NUMERIC(18,2) can hold, so crediting 5.00 overflows
    await pool.query('UPDATE accounts SET balance = 9999999999999999.00 WHERE id = $1', [target]);
    const before = await countTransactions(source);
    const key = uniqueKey('rollback');

    const result = await gql(REPLICA_1, TRANSFER, move(source, target, '5.00', key));

    expect(errorCode(result)).toBe('BALANCE_LIMIT_EXCEEDED');
    // the debit happened before the failing credit; none of it may have survived
    expect(await accountState(source)).toEqual({ balance: '100.00', held: '0.00' });
    expect(await accountState(target)).toEqual({ balance: '9999999999999999.00', held: '0.00' });
    expect(await countTransactions(source)).toBe(before);
    const stored = await pool.query('SELECT 1 FROM idempotency_keys WHERE key = $1', [key]);
    expect(stored.rowCount).toBe(0);
  });

  it('keeps the database constraints as a backstop: a negative balance cannot be written even by hand', async () => {
    const [a] = await createAccounts('USD');
    await expect(pool.query('UPDATE accounts SET balance = -1 WHERE id = $1', [a])).rejects.toThrow(
      /accounts_(balance|available)_check/,
    );
    await expect(pool.query('UPDATE accounts SET held = 1 WHERE id = $1', [a])).rejects.toThrow(
      /accounts_available_check/,
    );
  });
});

describe('input validation', () => {
  it.each([
    '0',
    '0.00',
    '-5',
    '1.234',
    'abc',
    '',
    ' 5',
    '1e3',
    '007',
    '5.',
    '.5',
    '1000000000000.00',
    '99999999999999999999',
  ])('rejects the amount %j', async (amount) => {
    const [a] = await createAccounts('USD');
    await fund(a, '100.00');
    const result = await gql(REPLICA_1, WITHDRAW, single(a, amount));
    expect(errorCode(result)).toBe('INVALID_AMOUNT');
    expect(await accountState(a)).toEqual({ balance: '100.00', held: '0.00' });
  });

  it('accepts the largest allowed amount and whole numbers', async () => {
    const [a] = await createAccounts('USD');
    const big = await gql(REPLICA_1, DEPOSIT, single(a, '999999999999.99'));
    expect(big.data?.deposit.transaction.amount).toBe('999999999999.99');
    const whole = await gql(REPLICA_1, WITHDRAW, single(a, '5'));
    expect(whole.data?.withdraw.transaction.amount).toBe('5.00');
  });

  it('rejects a JSON number or a numeric literal instead of silently rounding it', async () => {
    const [a] = await createAccounts('USD');
    await fund(a, '100.00');
    const asVariable = await gql(
      REPLICA_1,
      `mutation($input: AccountAmountInput!) { withdraw(input: $input) { replayed } }`,
      { input: { accountId: String(a), amount: 10, idempotencyKey: uniqueKey('num') } },
    );
    expect(asVariable.errors?.[0].message).toMatch(/string/);
    const asLiteral = await gql(
      REPLICA_1,
      `mutation { withdraw(input: { accountId: "${a}", amount: 10.5, idempotencyKey: "${uniqueKey('lit')}" }) { replayed } }`,
    );
    expect(asLiteral.errors?.[0].message).toMatch(/string/);
    expect(await accountState(a)).toEqual({ balance: '100.00', held: '0.00' });
  });

  it('rejects malformed ids and idempotency keys', async () => {
    expect(errorCode(await gql(REPLICA_1, WITHDRAW, single('abc', '1.00')))).toBe('INVALID_ID');
    expect(errorCode(await gql(REPLICA_1, WITHDRAW, single('0', '1.00')))).toBe('INVALID_ID');
    expect(errorCode(await gql(REPLICA_1, WITHDRAW, single('-3', '1.00')))).toBe('INVALID_ID');
    expect(errorCode(await gql(REPLICA_1, WITHDRAW, single(1, '1.00', '')))).toBe('INVALID_IDEMPOTENCY_KEY');
    expect(errorCode(await gql(REPLICA_1, WITHDRAW, single(1, '1.00', 'has space')))).toBe(
      'INVALID_IDEMPOTENCY_KEY',
    );
    expect(errorCode(await gql(REPLICA_1, WITHDRAW, single(1, '1.00', 'x'.repeat(129))))).toBe(
      'INVALID_IDEMPOTENCY_KEY',
    );
  });
});
