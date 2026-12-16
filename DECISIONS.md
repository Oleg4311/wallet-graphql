# Decisions

Why the project is built the way it is. Each section says what was chosen, what it costs, and what the alternative would have been.

## Money type

**Chosen:** `NUMERIC(18,2)` in PostgreSQL; integer cents (`bigint`) inside the domain; a decimal **string** in GraphQL (`"80.50"`).

- A JS `number` is a binary float: `0.1 + 0.2 !== 0.3`. A ledger cannot tolerate that, so no amount is ever a `number`. A unit test pins the difference.
- Input is parsed by a strict pattern (`80`, `80.5`, `80.50`; no sign, exponent, spaces, leading zeros or a third decimal) into cents. Anything else is `INVALID_AMOUNT`. The `Money` scalar refuses JSON numbers and numeric GraphQL literals instead of rounding them.
- Output is always rendered with two decimals (`"80.00"`), so a client never has to guess.
- Cents as `bigint` make addition, subtraction and comparison exact and trivial to reason about. SQL receives the amount as text cast to `numeric`.
- Alternative: a `Float` column, as the reference template starts with. The README output would then show `2500.1000000000004`-style values after a few operations and a balance could drift by a cent.
- Cost: only two-decimal currencies are supported. JPY (0 decimals) or KWD (3) would need a per-currency exponent. Written down as a limit.

## Primary keys and seed data

**Chosen:** `SERIAL` ids, and the seed never inserts an id by hand.

Inserting rows with explicit ids leaves the sequence at 1, so the first normal insert collides with a seeded row. The seed avoids it: users and accounts are inserted with
`ON CONFLICT DO NOTHING` on their natural unique keys (`users.name`, `accounts(user_id, label)`) and read back, and transactions come from the domain service. The sequences are always ahead of the data.

## Balance and available

**Chosen:** two stored numbers per account, kept in step with the history inside the same database transaction.

- `balance` = COMPLETED incoming − COMPLETED outgoing.
- `held` = sum of HELD outgoing transactions (money reserved, for example by a card authorisation).
- `available` = `balance − held`. Withdrawals and transfers are checked against `available`, never against `balance`.
- FAILED rows are history only: a declined attempt that has no effect on any number.
- Example from the seed: `Main` has balance 8189.18, a HELD 120.00, so available is 8069.18. A withdrawal of 8100.00 is refused even though it is below the balance.

Why store them instead of summing the history on every request? A stored balance is cheap to read and lets the database enforce `CHECK (balance >= 0)`,
`CHECK (balance >= held)` itself. The risk is drift between the number and the history, so the integration tests recompute the balance from the history after the concurrency scenarios and compare.
Alternative: derive everything from the history on read and lock only the account row. Simpler to keep consistent, slower as the history grows.

## Monthly statistics

**Chosen:** one row per calendar month **in UTC** and per currency, over all of the user's accounts in that currency. One SQL query, using `date_trunc('month', created_at AT TIME ZONE 'UTC')`.

- Only COMPLETED transactions count. HELD and FAILED never do.
- The history is read from the user's side. A transfer between two of the user's own accounts is neither income nor expense and is left out. A transfer to or from another user is expense or income.
- A refund (a deposit whose `parent_id` points at the payment it reverses) is reported as `refunds`, not as income; `net = income + refunds − expense`.
- Currencies are never added together: there is no FX, so a EUR and a USD row stay separate.
- UTC is a stated choice, not an accident: a user's local month would need a time zone per user. The tests write timestamps with `+03:00` and `-05:00` offsets and check they land in the UTC month, and check `23:59:59.999Z` against `00:00:00.000Z`.

## Mutations and concurrency

**Chosen:** pessimistic row locks in PostgreSQL. `SELECT ... FOR UPDATE` on the accounts involved, in ascending id order, inside a READ COMMITTED transaction.

What goes wrong without it: two requests both read balance 100, both decide that 80 is affordable, both write. With two replicas an in-process lock or a per-process queue does nothing, because the other replica is another process.
The row lock lives in the database, which both replicas share. The second request waits at the `SELECT ... FOR UPDATE` until the first commits, then reads 20 and is refused.

- Lock order: transfers lock both accounts in ascending id order, so two opposite transfers cannot deadlock (there is a test for 24 of them at once).
- Debit before credit inside a transfer, so a failing credit (for example a balance limit) shows the rollback working: the debit goes away with it.
- Defence in depth: `CHECK (balance >= 0)`, `CHECK (held >= 0)` and `CHECK (balance >= held)` on `accounts`. If the lock were ever removed, the second concurrent update would violate the constraint and be rejected (mapped to `INSUFFICIENT_FUNDS`) instead of overdrawing. I checked the tests catch the problem by removing the lock **and** the constraints once: 8 of the 9 concurrency tests failed.
- Why not SERIALIZABLE? It also works but needs a retry loop on serialisation failures. A row lock on a handful of rows is simpler to explain and has no retries.
- Cost: operations on one account are serialised. That is the point; operations on different accounts do not block each other.

## Idempotency and the transaction boundary

**Chosen:** the idempotency key is claimed **inside the same transaction** as the money movement.

One transaction per mutation:

1. `INSERT INTO idempotency_keys ... ON CONFLICT (key) DO NOTHING`. If it inserted, this request owns the key.
2. Lock the accounts, check the rules, change balances, append the history row.
3. Attach the new transaction id to the key row; commit.

Consequences:

- Same key, same data → the first insert did nothing; the stored request hash matches; the original transaction is returned with `replayed: true`.
- Same key, different data (or a different operation or account) → the hash differs → `IDEMPOTENCY_CONFLICT`. "Same data" means after normalisation: `"30"` and `"30.00"` are equal.
- Two copies of one request racing on two replicas: the primary key makes the second `INSERT` wait for the first transaction to finish, then do nothing. Exactly one applies it, the other replays it.
- Because the key and the money commit together, "key exists" and "money moved" cannot disagree, and a crash between the two is impossible.
- A rejected operation (insufficient funds, ...) rolls back, and the key goes with it, so the client can fix the cause and retry with the same key. Recording failures too would be the other valid choice; this one is simpler and never blocks a retry that could now succeed.
- Keys are global, not per client, because the demo has no clients. A real service would scope them per account owner.
- Keys are never expired here. A production system would delete old ones.

## Nested data in GraphQL

**Chosen:** one resolver per level. `user` → `accounts` → `transactions`, and `user` → `monthlyStats`. Nothing is loaded for a field the query does not ask for.

For the README query (accounts and statistics, no transactions) the database sees exactly three statements, which I counted in the PostgreSQL log: the user by name, the accounts of the user, and the statistics query.
Asking for `transactions` adds one query per account (N+1). With a handful of accounts per user that is acceptable; with many I would batch with DataLoader (one query with `account_id = ANY(...)` and a window function for the page limit). Page size is capped at 200.

## Database initialization

**Chosen:** migrations run as a separate one-shot Compose service (`migrate`) before any replica starts; `seed` runs after it; replicas start after both finish.

- Replicas never migrate on boot, so two replicas starting at once cannot race to change the schema.
- `prisma migrate deploy` is repeatable: applied migrations are skipped. It also takes a PostgreSQL advisory lock, so if two migrate runs overlap anyway, one waits.
- On a platform without Compose ordering, the same rule is: run `npx prisma migrate deploy` as a release or pre-deploy command, once per release, not in the web process.
- The migration SQL is generated from the Prisma schema, with the integrity `CHECK`s Prisma cannot express appended by hand.
- The seed is idempotent through the same mechanism as the API: fixed idempotency keys. Running it again replays every step and changes nothing (it prints `0 operations applied, 28 already present`).

## Dockerfile

Multi-stage on `node:22-bookworm-slim`. The build stage installs everything, generates the Prisma client and compiles; the final stage gets production `node_modules`, `dist`, the Prisma schema and migrations, the demo page and the examples, and runs as the unprivileged `node` user.
One image serves the replicas, the migration step and the seed (only the command differs), so what is migrated is exactly what runs.

Measured: image 780 MB (the base is 326 MB; production `node_modules` are 328 MB, mostly Prisma's engines and CLI, which the migrate step needs; `dist` is 260 KB). A replica restarts and answers `/health` in about 1.9 s.
Smaller would be possible by running migrations from a separate tooling image; I kept one image for simplicity. Install and `prisma generate` retry on network errors because Prisma downloads its engines at build time.

## Layers

`src/graphql` only maps the schema onto the domain service. `src/wallet` holds the rules and knows nothing of GraphQL or SQL. `src/data` is the only place with SQL and Prisma.
The domain errors (`WalletError`) carry a stable `code`; the GraphQL layer turns them into `extensions.code`, and everything else becomes a generic "Internal server error" so internals do not leak.
Read-only mode lives in the mutation resolver, before the domain is called, and has a unit test.

## Public demo

The hosted page, if there is one, runs with `READ_ONLY=true`: the data is fictional and mutations return `READ_ONLY_MODE`. This API has no authentication, so open mutations on the internet would let anyone rewrite the ledger.
A free single-service host runs one replica. On Render's free plan there is no pre-deploy step, so the start command runs `prisma migrate deploy` and the idempotent seed before the server; that is safe with one replica, and with several the one-shot migrate step shown in `docker-compose.yml` is the right shape. Render's single free PostgreSQL per workspace is not used for this repository; the blueprint expects a connection string for any free external PostgreSQL. The two-replica behaviour is demonstrated locally and in CI, where Compose starts both, and the tests assert that the competing requests really were served by different replicas.

## Dependencies

NestJS 11 with `@nestjs/graphql` 13 and Apollo Server 5 (the combination `@nestjs/apollo` 13 supports) and Prisma 6. `npm audit` reports no vulnerabilities; the lock file relies on a few `overrides` to pull patched versions of transitive packages (`@graphql-tools/utils`, `ws`, `glob`, `minimatch`, `effect`, `deepmerge-ts`).
Apollo Server 5 is marked deprecated upstream with end of life in June 2027; moving on means the next major of `@nestjs/graphql`/`@nestjs/apollo`, which requires NestJS 12.
