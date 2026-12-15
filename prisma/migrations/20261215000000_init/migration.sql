-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "transaction_type" AS ENUM ('DEPOSIT', 'WITHDRAWAL', 'TRANSFER');

-- CreateEnum
CREATE TYPE "transaction_status" AS ENUM ('HELD', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "users" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "balance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "held" DECIMAL(18,2) NOT NULL DEFAULT 0,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" SERIAL NOT NULL,
    "type" "transaction_type" NOT NULL,
    "status" "transaction_status" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "account_from_id" INTEGER,
    "account_to_id" INTEGER,
    "parent_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "key" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "transaction_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_name_key" ON "users"("name");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_user_id_label_key" ON "accounts"("user_id", "label");

-- CreateIndex
CREATE INDEX "transactions_account_from_id_created_at_idx" ON "transactions"("account_from_id", "created_at");

-- CreateIndex
CREATE INDEX "transactions_account_to_id_created_at_idx" ON "transactions"("account_to_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_keys_transaction_id_key" ON "idempotency_keys"("transaction_id");

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_from_id_fkey" FOREIGN KEY ("account_from_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_to_id_fkey" FOREIGN KEY ("account_to_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Integrity rules that Prisma cannot express. They are the last line of defence: the application checks
-- the same rules first, but a bug (or a second writer) cannot break them past this point.

-- Balances never go negative, and reserved funds never exceed the balance, so available >= 0 always holds.
ALTER TABLE "accounts"
  ADD CONSTRAINT "accounts_balance_check" CHECK ("balance" >= 0),
  ADD CONSTRAINT "accounts_held_check" CHECK ("held" >= 0),
  ADD CONSTRAINT "accounts_available_check" CHECK ("balance" >= "held"),
  ADD CONSTRAINT "accounts_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$');

-- Every transaction moves a positive amount and has the shape its type promises.
ALTER TABLE "transactions"
  ADD CONSTRAINT "transactions_amount_check" CHECK ("amount" > 0),
  ADD CONSTRAINT "transactions_shape_check" CHECK (
    ("type" = 'DEPOSIT' AND "account_from_id" IS NULL AND "account_to_id" IS NOT NULL)
    OR ("type" = 'WITHDRAWAL' AND "account_from_id" IS NOT NULL AND "account_to_id" IS NULL)
    OR ("type" = 'TRANSFER' AND "account_from_id" IS NOT NULL AND "account_to_id" IS NOT NULL
        AND "account_from_id" <> "account_to_id")
  );
