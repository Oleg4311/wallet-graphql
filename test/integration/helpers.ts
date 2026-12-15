import { Pool } from 'pg';

/** The stack comes from docker-compose.yml; these are its published ports on localhost. */
export const REPLICA_1 = process.env.WALLET_REPLICA1_URL ?? 'http://127.0.0.1:4101';
export const REPLICA_2 = process.env.WALLET_REPLICA2_URL ?? 'http://127.0.0.1:4102';
export const GATEWAY = process.env.WALLET_GATEWAY_URL ?? 'http://127.0.0.1:8090';
export const REPLICAS = [REPLICA_1, REPLICA_2] as const;

export const pool = new Pool({
  connectionString: process.env.TEST_DATABASE_URL ?? 'postgresql://wallet:wallet@127.0.0.1:55433/wallet',
  max: 4,
});

export interface GraphQLResult<T = Record<string, any>> {
  status: number;
  replica: string | null;
  data: T | null;
  errors: Array<{ message: string; extensions?: Record<string, any> }> | undefined;
}

export async function gql<T = Record<string, any>>(
  baseUrl: string,
  query: string,
  variables?: Record<string, unknown>,
): Promise<GraphQLResult<T>> {
  const response = await fetch(`${baseUrl}/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json()) as { data?: T | null; errors?: GraphQLResult['errors'] };
  return {
    status: response.status,
    replica: response.headers.get('x-replica-id'),
    data: body.data ?? null,
    errors: body.errors,
  };
}

export const errorCode = (result: GraphQLResult): string | undefined => result.errors?.[0]?.extensions?.code;

const OPERATION_FIELDS = 'replayed transaction { id type status amount currency accountFromId accountToId }';

export const DEPOSIT = `mutation($input: AccountAmountInput!) { deposit(input: $input) { ${OPERATION_FIELDS} } }`;
export const WITHDRAW = `mutation($input: AccountAmountInput!) { withdraw(input: $input) { ${OPERATION_FIELDS} } }`;
export const TRANSFER = `mutation($input: TransferInput!) { transfer(input: $input) { ${OPERATION_FIELDS} } }`;

let counter = 0;
export const uniqueKey = (prefix = 'it'): string =>
  `${prefix}-${Date.now().toString(36)}-${process.pid}-${counter++}`;

/** Creates a throwaway user with one account per currency and returns the account ids. */
export async function createAccounts(...currencies: string[]): Promise<number[]> {
  const name = `test-${uniqueKey('user')}`;
  const user = await pool.query<{ id: number }>('INSERT INTO users (name) VALUES ($1) RETURNING id', [name]);
  const ids: number[] = [];
  for (const [index, currency] of currencies.entries()) {
    const account = await pool.query<{ id: number }>(
      'INSERT INTO accounts (user_id, label, currency) VALUES ($1, $2, $3) RETURNING id',
      [user.rows[0].id, `acc-${index}`, currency],
    );
    ids.push(account.rows[0].id);
  }
  return ids;
}

/** Funds an account through the public API so the ledger and the balance stay consistent. */
export async function fund(accountId: number, amount: string): Promise<void> {
  const result = await gql(REPLICA_1, DEPOSIT, {
    input: { accountId: String(accountId), amount, idempotencyKey: uniqueKey('fund') },
  });
  if (result.errors) throw new Error(`funding failed: ${JSON.stringify(result.errors)}`);
}

export async function accountState(accountId: number): Promise<{ balance: string; held: string }> {
  const row = await pool.query<{ balance: string; held: string }>(
    'SELECT balance::text, held::text FROM accounts WHERE id = $1',
    [accountId],
  );
  return row.rows[0];
}

/** Balance recomputed from the history: COMPLETED incoming minus COMPLETED outgoing. Must equal accounts.balance. */
export async function ledgerBalance(accountId: number): Promise<string> {
  const row = await pool.query<{ total: string }>(
    `SELECT (COALESCE(SUM(amount) FILTER (WHERE account_to_id = $1), 0)
           - COALESCE(SUM(amount) FILTER (WHERE account_from_id = $1), 0))::text AS total
     FROM transactions
     WHERE status = 'COMPLETED' AND (account_to_id = $1 OR account_from_id = $1)`,
    [accountId],
  );
  return row.rows[0].total;
}

export async function countTransactions(accountId: number): Promise<number> {
  const row = await pool.query<{ n: string }>(
    'SELECT count(*)::text AS n FROM transactions WHERE account_from_id = $1 OR account_to_id = $1',
    [accountId],
  );
  return Number(row.rows[0].n);
}
