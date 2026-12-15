import { GATEWAY, REPLICA_1, createAccounts, gql, pool, uniqueKey } from './helpers';

afterAll(() => pool.end());

const STATS = `query($name: String!, $currency: String) {
  user(name: $name) { monthlyStats(currency: $currency) { month currency income expense refunds net operations } }
}`;

async function userNameOf(accountId: number): Promise<string> {
  const row = await pool.query<{ name: string }>(
    'SELECT u.name FROM users u JOIN accounts a ON a.user_id = u.id WHERE a.id = $1',
    [accountId],
  );
  return row.rows[0].name;
}

/** Inserts history rows directly so that timestamps can be placed exactly where the test needs them. */
async function insert(
  type: 'DEPOSIT' | 'WITHDRAWAL' | 'TRANSFER',
  status: 'COMPLETED' | 'HELD' | 'FAILED',
  amount: string,
  from: number | null,
  to: number | null,
  at: string,
  parent: number | null = null,
): Promise<number> {
  const row = await pool.query<{ id: number }>(
    `INSERT INTO transactions (type, status, amount, account_from_id, account_to_id, parent_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [type, status, amount, from, to, parent, at],
  );
  return row.rows[0].id;
}

describe('monthly statistics', () => {
  it('cuts months at midnight UTC, to the millisecond, whatever offset the timestamp is written in', async () => {
    const [usd] = await createAccounts('USD');
    await insert('DEPOSIT', 'COMPLETED', '10.00', null, usd, '2026-01-31T23:59:59.999Z'); // last instant of January
    await insert('DEPOSIT', 'COMPLETED', '20.00', null, usd, '2026-02-01T00:00:00.000Z'); // first instant of February
    await insert('DEPOSIT', 'COMPLETED', '1.00', null, usd, '2026-02-01T00:30:00+03:00'); // = 21:30 UTC on 31 January
    await insert('DEPOSIT', 'COMPLETED', '2.00', null, usd, '2026-01-31T20:00:00-05:00'); // = 01:00 UTC on 1 February
    await insert('WITHDRAWAL', 'COMPLETED', '4.50', usd, null, '2026-02-28T23:59:59.999Z');
    await insert('WITHDRAWAL', 'COMPLETED', '0.25', usd, null, '2026-03-01T00:00:00.000Z');

    const result = await gql(REPLICA_1, STATS, { name: await userNameOf(usd) });

    expect(result.data?.user.monthlyStats).toEqual([
      {
        month: '2026-03',
        currency: 'USD',
        income: '0.00',
        expense: '0.25',
        refunds: '0.00',
        net: '-0.25',
        operations: 1,
      },
      {
        month: '2026-02',
        currency: 'USD',
        income: '22.00',
        expense: '4.50',
        refunds: '0.00',
        net: '17.50',
        operations: 3,
      },
      {
        month: '2026-01',
        currency: 'USD',
        income: '11.00',
        expense: '0.00',
        refunds: '0.00',
        net: '11.00',
        operations: 2,
      },
    ]);
  });

  it("keeps currencies apart and groups the user's accounts of one currency together", async () => {
    const [usd1, usd2, eur] = await createAccounts('USD', 'USD', 'EUR');
    await insert('DEPOSIT', 'COMPLETED', '100.00', null, usd1, '2026-05-10T10:00:00Z');
    await insert('DEPOSIT', 'COMPLETED', '50.00', null, usd2, '2026-05-11T10:00:00Z');
    await insert('DEPOSIT', 'COMPLETED', '70.00', null, eur, '2026-05-12T10:00:00Z');
    const name = await userNameOf(usd1);

    const all = await gql(REPLICA_1, STATS, { name });
    expect(all.data?.user.monthlyStats).toEqual([
      {
        month: '2026-05',
        currency: 'EUR',
        income: '70.00',
        expense: '0.00',
        refunds: '0.00',
        net: '70.00',
        operations: 1,
      },
      {
        month: '2026-05',
        currency: 'USD',
        income: '150.00',
        expense: '0.00',
        refunds: '0.00',
        net: '150.00',
        operations: 2,
      },
    ]);

    const onlyEur = await gql(REPLICA_1, STATS, { name, currency: 'eur' });
    expect(onlyEur.data?.user.monthlyStats).toHaveLength(1);
    expect(onlyEur.data?.user.monthlyStats[0]).toMatchObject({ currency: 'EUR', income: '70.00' });
  });

  it('ignores HELD and FAILED rows, treats own-account transfers as neutral, and reports refunds separately', async () => {
    const [main, savings] = await createAccounts('USD', 'USD');
    const [friend] = await createAccounts('USD');
    await insert('DEPOSIT', 'COMPLETED', '1000.00', null, main, '2026-06-01T09:00:00Z');
    await insert('TRANSFER', 'COMPLETED', '300.00', main, savings, '2026-06-02T09:00:00Z'); // between own accounts
    await insert('TRANSFER', 'COMPLETED', '40.00', main, friend, '2026-06-03T09:00:00Z'); // to another user: expense
    await insert('TRANSFER', 'COMPLETED', '15.00', friend, main, '2026-06-04T09:00:00Z'); // from another user: income
    const payment = await insert('WITHDRAWAL', 'COMPLETED', '60.00', main, null, '2026-06-05T09:00:00Z');
    await insert('DEPOSIT', 'COMPLETED', '60.00', null, main, '2026-06-06T09:00:00Z', payment); // refund of that payment
    await insert('WITHDRAWAL', 'HELD', '500.00', main, null, '2026-06-07T09:00:00Z'); // reserved only
    await insert('WITHDRAWAL', 'FAILED', '900.00', main, null, '2026-06-08T09:00:00Z'); // declined

    const result = await gql(REPLICA_1, STATS, { name: await userNameOf(main) });

    expect(result.data?.user.monthlyStats).toEqual([
      // income 1000 + 15, expense 40 + 60, refunds 60; the 300 own transfer, HELD and FAILED rows are absent
      {
        month: '2026-06',
        currency: 'USD',
        income: '1015.00',
        expense: '100.00',
        refunds: '60.00',
        net: '975.00',
        operations: 5,
      },
    ]);
  });
});

describe('user query', () => {
  it('returns accounts with balance, held and available, plus history, for a seeded user', async () => {
    const result = await gql(
      GATEWAY,
      `{ user(name: "Marta Lindgren") { id name accounts { label currency balance held available transactions(limit: 2) { type status direction amount } } } }`,
    );
    const accounts = result.data?.user.accounts as Array<{
      label: string;
      balance: string;
      held: string;
      available: string;
      transactions: unknown[];
    }>;
    const main = accounts.find((a) => a.label === 'Main');
    expect(main).toMatchObject({ balance: '8189.18', held: '120.00', available: '8069.18' });
    expect(main?.transactions).toHaveLength(2);
    expect(accounts.map((a) => a.label)).toEqual(['Main', 'Savings', 'Euro trip', 'London']);
  });

  it('shows a held payment and a declined attempt in the history without counting them in the balance', async () => {
    const result = await gql(
      GATEWAY,
      `{ user(name: "Marta Lindgren") { accounts { label transactions(limit: 50) { status amount } } } }`,
    );
    const main = (
      result.data?.user.accounts as Array<{
        label: string;
        transactions: Array<{ status: string; amount: string }>;
      }>
    ).find((a) => a.label === 'Main');
    expect(main?.transactions.filter((t) => t.status === 'HELD')).toEqual([
      { status: 'HELD', amount: '120.00' },
    ]);
    expect(main?.transactions.filter((t) => t.status === 'FAILED')).toEqual([
      { status: 'FAILED', amount: '9999.00' },
    ]);
  });

  it('matches names exactly and returns null for an unknown user', async () => {
    expect((await gql(GATEWAY, `{ user(name: "marta lindgren") { id } }`)).data?.user).toBeNull();
    expect((await gql(GATEWAY, `{ user(name: "${uniqueKey('nobody')}") { id } }`)).data?.user).toBeNull();
  });

  it('caps the page size', async () => {
    const result = await gql(
      GATEWAY,
      `{ user(name: "Marta Lindgren") { accounts { transactions(limit: 100000) { id } } } }`,
    );
    expect(result.errors).toBeUndefined();
  });

  it('serves the demo page and its example query', async () => {
    const page = await fetch(`${GATEWAY}/demo`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Wallet GraphQL demo');
    const example = await fetch(`${GATEWAY}/demo/example-query`);
    expect(example.status).toBe(200);
    expect(await example.text()).toContain('user(name: "Marta Lindgren")');
  });

  it('runs the example query shown on the demo page', async () => {
    const text = await (await fetch(`${GATEWAY}/demo/example-query`)).text();
    const result = await gql(GATEWAY, text);
    expect(result.errors).toBeUndefined();
    expect(result.data?.user.monthlyStats.length).toBeGreaterThan(0);
  });
});
