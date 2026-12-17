# wallet-graphql

[![CI](https://github.com/Oleg4311/wallet-graphql/actions/workflows/ci.yml/badge.svg)](https://github.com/Oleg4311/wallet-graphql/actions/workflows/ci.yml)

A small multi-currency wallet API built to show how money code stays correct when it runs in **two replicas
against one PostgreSQL**. NestJS, GraphQL (code-first), Prisma, PostgreSQL, Docker Compose.

- Query a user by name: accounts, currency, balance, **available** balance (balance minus funds on hold),
  transaction history, and **monthly statistics per currency**.
- Mutations: `deposit`, `withdraw`, `transfer` (same-currency accounts only), each with a clear error code.
- Amounts are exact: stored as `NUMERIC(18,2)`, handled as integer cents, sent as strings. No JS `number` anywhere.
- Every mutation takes an **idempotency key**: a retry returns the first result, a reused key with different data is a conflict.
- Two simultaneous withdrawals of 80 from a balance of 100, sent to different replicas: exactly one succeeds, the balance ends at 20.
- A small `/demo` page shows users, accounts, balance vs available, history and statistics.

The functional scenario (wallet with accounts, holds and a transaction history) follows the public task
[template-319](https://github.com/hopeinframeworks/template-319). The schema, code, tests, demo data and documentation here are my own.

**Public demo:** https://wallet-graphql.onrender.com/demo (read-only, one replica, free hosting: the first request after idle takes about a minute). Mutations and the two-replica setup run locally (below) and in CI.

## Run it

Requires Docker with Compose v2 and Node 22 (Node is only needed for the tests and the helper script).

```bash
docker compose up --build -d --wait
```

Start order: PostgreSQL → **migrate** (one-shot) → **seed** (one-shot) → two API replicas → nginx.
Both one-shot steps are safe to repeat.

| What                           | URL                                                 |
| ------------------------------ | --------------------------------------------------- |
| Demo page                      | <http://localhost:8090/demo>                        |
| GraphQL endpoint and explorer  | <http://localhost:8090/graphql>                     |
| Health                         | <http://localhost:8090/health>                      |
| Replica 1 / Replica 2 directly | <http://localhost:4101> / <http://localhost:4102>   |
| PostgreSQL (for the tests)     | `postgresql://wallet:wallet@localhost:55433/wallet` |

Every response carries an `X-Replica-Id` header, so you can see which replica answered. Stop and wipe everything with
`docker compose down -v`. If a host port is taken, set `WALLET_HTTP_PORT`, `WALLET_REPLICA1_PORT`, `WALLET_REPLICA2_PORT`
or `WALLET_DB_PORT` (see `.env.example`).

## Example query

[`examples/user-overview.graphql`](examples/user-overview.graphql) is the query behind the demo page. A shorter one, sent with curl
(the demo data is fictional and the seed is deterministic, so the output below is what a fresh stack returns):

```bash
curl -s http://localhost:8090/graphql -H 'content-type: application/json' -d @examples/overview-short.json
```

```json
{
  "data": {
    "user": {
      "name": "Marta Lindgren",
      "accounts": [
        {
          "id": "1",
          "label": "Main",
          "currency": "USD",
          "balance": "8189.18",
          "held": "120.00",
          "available": "8069.18"
        },
        {
          "id": "2",
          "label": "Savings",
          "currency": "USD",
          "balance": "500.00",
          "held": "0.00",
          "available": "500.00"
        },
        {
          "id": "3",
          "label": "Euro trip",
          "currency": "EUR",
          "balance": "607.70",
          "held": "0.00",
          "available": "607.70"
        },
        {
          "id": "4",
          "label": "London",
          "currency": "GBP",
          "balance": "364.80",
          "held": "0.00",
          "available": "364.80"
        }
      ],
      "monthlyStats": [
        { "month": "2026-12", "income": "2525.10", "expense": "0.00", "refunds": "0.00", "net": "2525.10" },
        { "month": "2026-11", "income": "2700.10", "expense": "290.45", "refunds": "0.00", "net": "2409.65" },
        { "month": "2026-10", "income": "2600.10", "expense": "64.07", "refunds": "18.40", "net": "2554.43" },
        { "month": "2026-09", "income": "1200.00", "expense": "0.00", "refunds": "0.00", "net": "1200.00" }
      ]
    }
  }
}
```

`Main` holds 8189.18 but 120.00 is reserved by a card authorisation, so only 8069.18 is available.
October and November show the month boundary: a deposit at `2026-10-31T23:59:59.999Z` counts in October,
one at `2026-11-01T00:00:00.000Z` in November. The 500.00 move from Main to Savings is a transfer between the
user's own accounts and is neither income nor expense.

## Try the mutations

Ready-made request bodies are in [`examples/`](examples). Account ids below are those of a fresh stack. These change local data.

```bash
curl -s http://localhost:8090/graphql -H 'content-type: application/json' -d @examples/withdraw.json   # replayed: false
curl -s http://localhost:8090/graphql -H 'content-type: application/json' -d @examples/withdraw.json   # replayed: true, same transaction id
curl -s http://localhost:8090/graphql -H 'content-type: application/json' -d @examples/withdraw-conflict.json
```

First call: the withdrawal of 80.00 is applied.
Second call, same key and data: `"replayed": true` and the same transaction, the balance is not touched again.
Third call, same key but 81.00:

```json
{
  "errors": [
    {
      "message": "This idempotency key was already used for a different request. Use a new key for a new operation.",
      "path": ["withdraw"],
      "extensions": { "code": "IDEMPOTENCY_CONFLICT" }
    }
  ],
  "data": null
}
```

More: `examples/deposit.json`, `examples/transfer.json`, and `examples/withdraw-too-much.json`, which fails with

```json
{
  "extensions": {
    "code": "INSUFFICIENT_FUNDS",
    "available": "7989.18",
    "balance": "8109.18",
    "held": "120.00",
    "requested": "99999.00"
  }
}
```

Error codes: `INVALID_AMOUNT`, `INVALID_ID`, `INVALID_IDEMPOTENCY_KEY`, `ACCOUNT_NOT_FOUND`, `INSUFFICIENT_FUNDS`,
`CURRENCY_MISMATCH`, `SAME_ACCOUNT`, `IDEMPOTENCY_CONFLICT`, `BALANCE_LIMIT_EXCEEDED`, `READ_ONLY_MODE`.
Amounts must be strings such as `"80.50"`; a JSON number is rejected rather than rounded.

## Reproduce the concurrent withdrawal

```bash
docker compose up --build -d --wait
npm ci
npm run race
```

The script creates a throwaway account with 100.00, then fires two withdrawals of 80.00 at the same moment, one at each replica:

```
Account 60 funded with 100.00 USD. Firing two withdrawals of 80.00 at once...

request 1 -> replica-1: ACCEPTED  transaction 144
request 2 -> replica-2: REJECTED  INSUFFICIENT_FUNDS: Account 60 has 20.00 USD available, 80.00 requested.

final balance: 20.00   accepted: 1   handled by different replicas: true
```

Which request wins varies from run to run; the outcome does not. The same scenario, repeated and with extra variants, is in
[`test/integration/concurrency.spec.ts`](test/integration/concurrency.spec.ts) (see Tests).

## How it is built

```
src/graphql   schema, resolvers, Money scalar, error mapping   (no rules, no SQL)
src/wallet    money rules, idempotency flow, queries' limits   (no GraphQL, no SQL)
src/data      Prisma/SQL: row locks, balance updates, history, statistics
src/seed      fictional demo data, replayed through the domain service
```

The reasoning behind each choice (money type, transaction boundary, locking, idempotency, migrations, image) is in
[DECISIONS.md](DECISIONS.md). In short: a withdrawal opens one PostgreSQL transaction, claims the idempotency key, locks the account
row with `SELECT ... FOR UPDATE`, checks `balance - held`, updates the balance and appends the history row, then commits.
The database, not the process, serialises concurrent requests, so it makes no difference how many replicas run.
`CHECK` constraints on `accounts` are a second line of defence.

## Tests

```bash
npm run typecheck && npm run lint && npm run build
npm run test:unit                       # pure rules, no database
docker compose up --build -d --wait
npm run test:integration                # real PostgreSQL, two replicas
docker compose down -v
```

The integration suite talks to the running stack over HTTP and checks:

- two withdrawals of 80 from 100 on different replicas: one passes, one fails, balance 20, and the two requests really were served by `replica-1` and `replica-2` (repeated six times, alternating the order);
- 20 withdrawals of 10 from 100 spread over both replicas: exactly 10 pass; opposite transfers at the same time neither deadlock nor lose money;
- a repeated request replays the first result; the same key sent to both replicas at once is applied once; the same key with other data is a conflict; a rejected operation does not burn its key;
- a transfer whose credit side fails is rolled back completely, including the debit and the idempotency key;
- monthly statistics at the month boundary (to the millisecond, UTC, timestamps written with other offsets), per currency, with own-account transfers, refunds, held and failed rows;
- holds lower the available balance but not the balance; invalid amounts, ids and keys are rejected.

I also removed the row lock and the `CHECK` constraints once to make sure the concurrency tests notice: 8 of the 9 failed. They pass again with the code as committed.

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs type check, lint, format check, unit tests and build, then starts the full Compose stack
(two replicas) and runs the integration suite and `npm run race`.

## Deploy a free public demo

The repository contains a Render blueprint ([`render.yaml`](render.yaml)): one **read-only** replica on Render's free web plan.
Render allows one free PostgreSQL per workspace, so the database comes from a free external provider such as [Neon](https://neon.com).

1. Create a free Neon project and copy the **direct** connection string (turn off "Pooled connection"). Migrations take a PostgreSQL advisory lock, which a transaction pooler does not support. It must end in `?sslmode=require`.
2. In Render choose **New → Blueprint**, pick this repository, and paste the connection string as `DATABASE_URL` when asked.
3. Render builds the image and starts it. The start command applies migrations, loads the (idempotent) seed, then starts the server. Open `/demo`.

Free tiers have limits: the Render service sleeps after 15 minutes without traffic and the first request after that takes about a minute; Neon's free compute also suspends when idle. `READ_ONLY=true` makes every mutation return `READ_ONLY_MODE`, which is what you want for a public page that has no login.

## Public demo and replicas

The public page is read-only (`READ_ONLY=true` makes every mutation return `READ_ONLY_MODE`) and, on a free single-service host, runs a single replica.
Two replicas are shown locally (`docker compose up`) and in CI, as above. Details in [DECISIONS.md](DECISIONS.md#public-demo).

## Limits

- Currencies with two decimal places only (USD, EUR, GBP, ...). No FX: transfers need the same currency.
- No users, login or authorisation: this is a ledger demo, not a product. Do not expose the mutations to the internet as they are.
- Holds are created only by the seed; there is no API to place or release one.
- The amount of one operation is capped at 999,999,999,999.99.

## License

MIT, see [LICENSE](LICENSE).
