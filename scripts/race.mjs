// Reproduces the concurrent withdrawal from the README against the two local replicas:
// an account holds 100.00, two requests for 80.00 are fired at the same moment, one at each replica.
//
//   docker compose up --build -d --wait
//   npm run race
//
// It creates its own throwaway user and account through psql inside the db container.
import { spawnSync } from 'node:child_process';

const replicas = [
  process.env.WALLET_REPLICA1_URL ?? 'http://127.0.0.1:4101',
  process.env.WALLET_REPLICA2_URL ?? 'http://127.0.0.1:4102',
];

function sql(statement) {
  const result = spawnSync(
    'docker',
    ['compose', 'exec', '-T', 'db', 'psql', '-U', 'wallet', '-d', 'wallet', '-qtAX', '-c', statement],
    {
      encoding: 'utf8',
    },
  );
  if (result.status !== 0) throw new Error(`psql failed: ${result.stderr || result.error}`);
  return result.stdout.trim().split('\n')[0];
}

async function graphql(baseUrl, query, variables) {
  const response = await fetch(`${baseUrl}/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  return { replica: response.headers.get('x-replica-id'), body: await response.json() };
}

const DEPOSIT = `mutation($input: AccountAmountInput!) { deposit(input: $input) { transaction { id amount } } }`;
const WITHDRAW = `mutation($input: AccountAmountInput!) { withdraw(input: $input) { replayed transaction { id amount status } } }`;

const tag = Date.now().toString(36);
const userId = sql(`INSERT INTO users (name) VALUES ('race-${tag}') RETURNING id`);
const accountId = sql(
  `INSERT INTO accounts (user_id, label, currency) VALUES (${userId}, 'race', 'USD') RETURNING id`,
);

await graphql(replicas[0], DEPOSIT, {
  input: { accountId, amount: '100.00', idempotencyKey: `race-${tag}-fund` },
});
console.log(`Account ${accountId} funded with 100.00 USD. Firing two withdrawals of 80.00 at once...\n`);

const attempts = await Promise.all(
  replicas.map((url, index) =>
    graphql(url, WITHDRAW, {
      input: { accountId, amount: '80.00', idempotencyKey: `race-${tag}-w${index + 1}` },
    }),
  ),
);

attempts.forEach(({ replica, body }, index) => {
  const outcome = body.errors
    ? `REJECTED  ${body.errors[0].extensions.code}: ${body.errors[0].message}`
    : `ACCEPTED  transaction ${body.data.withdraw.transaction.id}`;
  console.log(`request ${index + 1} -> ${replica}: ${outcome}`);
});

const balance = sql(`SELECT balance FROM accounts WHERE id = ${accountId}`);
const accepted = attempts.filter(({ body }) => !body.errors).length;
console.log(
  `\nfinal balance: ${balance}   accepted: ${accepted}   handled by different replicas: ${attempts[0].replica !== attempts[1].replica}`,
);
if (accepted !== 1 || balance !== '20.00') {
  console.error('UNEXPECTED: the account was overdrawn or both requests failed.');
  process.exit(1);
}
