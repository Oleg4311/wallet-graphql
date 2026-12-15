import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { WalletError } from '../common/errors';
import { IdempotencyRepository } from '../data/idempotency.repository';
import { LedgerRepository } from '../data/ledger.repository';
import { Tx, UnitOfWork } from '../data/unit-of-work';
import { Cents, formatCents, parseAmount } from './money';
import {
  AccountRecord,
  OperationResult,
  TransactionRecord,
  TransactionStatus,
  TransactionType,
} from './types';

const KEY_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;
const ID_PATTERN = /^[1-9]\d{0,9}$/;
const MAX_INT = 2_147_483_647;

/** Optional per-call context. `at` backdates the transaction; the seed uses it, the API never does. */
export interface OperationContext {
  at?: Date;
}

export interface DepositInput {
  accountId: string;
  amount: string;
  idempotencyKey: string;
}

export interface TransferInput {
  fromAccountId: string;
  toAccountId: string;
  amount: string;
  idempotencyKey: string;
}

/**
 * The rules of money movement. This class knows nothing about GraphQL or SQL: it validates input,
 * decides whether an operation is allowed, and orders the repository calls inside one unit of work.
 *
 * Every operation follows the same shape:
 *   1. validate and normalise the input (no database yet);
 *   2. open a transaction, claim the idempotency key (or replay the stored result);
 *   3. lock the accounts involved, check the rules against the locked balances;
 *   4. change balances and append the history row;
 *   5. commit. Any error before this point rolls everything back, including the key.
 */
@Injectable()
export class WalletService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly ledger: LedgerRepository,
    private readonly idempotency: IdempotencyRepository,
  ) {}

  deposit(input: DepositInput, context: OperationContext = {}): Promise<OperationResult> {
    const accountId = parseId(input.accountId);
    const amount = parseAmount(input.amount);
    const key = parseKey(input.idempotencyKey);
    return this.execute('deposit', key, { accountId, amount: amount.toString() }, async (tx) => {
      const account = await this.lockOne(tx, accountId);
      await this.ledger.changeAccount(tx, account.id, amount, 0n);
      return this.ledger.insertTransaction(tx, {
        type: TransactionType.DEPOSIT,
        status: TransactionStatus.COMPLETED,
        amount,
        currency: account.currency,
        accountFromId: null,
        accountToId: account.id,
        createdAt: context.at ?? new Date(),
      });
    });
  }

  withdraw(input: DepositInput, context: OperationContext = {}): Promise<OperationResult> {
    const accountId = parseId(input.accountId);
    const amount = parseAmount(input.amount);
    const key = parseKey(input.idempotencyKey);
    return this.execute('withdraw', key, { accountId, amount: amount.toString() }, async (tx) => {
      const account = await this.lockOne(tx, accountId);
      requireAvailable(account, amount);
      await this.ledger.changeAccount(tx, account.id, -amount, 0n);
      return this.ledger.insertTransaction(tx, {
        type: TransactionType.WITHDRAWAL,
        status: TransactionStatus.COMPLETED,
        amount,
        currency: account.currency,
        accountFromId: account.id,
        accountToId: null,
        createdAt: context.at ?? new Date(),
      });
    });
  }

  transfer(input: TransferInput, context: OperationContext = {}): Promise<OperationResult> {
    const fromId = parseId(input.fromAccountId);
    const toId = parseId(input.toAccountId);
    const amount = parseAmount(input.amount);
    const key = parseKey(input.idempotencyKey);
    if (fromId === toId)
      throw new WalletError('SAME_ACCOUNT', 'Source and destination must be different accounts.');
    return this.execute('transfer', key, { fromId, toId, amount: amount.toString() }, async (tx) => {
      const accounts = await this.ledger.lockAccounts(tx, [fromId, toId]);
      const from = accounts.find((a) => a.id === fromId);
      const to = accounts.find((a) => a.id === toId);
      if (!from) throw notFound(fromId);
      if (!to) throw notFound(toId);
      if (from.currency !== to.currency) {
        throw new WalletError(
          'CURRENCY_MISMATCH',
          `Cannot transfer between ${from.currency} and ${to.currency} accounts.`,
          {
            fromCurrency: from.currency,
            toCurrency: to.currency,
          },
        );
      }
      requireAvailable(from, amount);
      // Debit first, then credit: if the credit fails (for example a balance limit), the debit rolls back with it.
      await this.ledger.changeAccount(tx, from.id, -amount, 0n);
      await this.ledger.changeAccount(tx, to.id, amount, 0n);
      return this.ledger.insertTransaction(tx, {
        type: TransactionType.TRANSFER,
        status: TransactionStatus.COMPLETED,
        amount,
        currency: from.currency,
        accountFromId: from.id,
        accountToId: to.id,
        createdAt: context.at ?? new Date(),
      });
    });
  }

  // --- Used by the demo seed only; not part of the GraphQL API. ---

  /** Reserves funds (a card authorisation): `held` grows, `balance` does not change, available shrinks. */
  placeHold(input: DepositInput, context: OperationContext = {}): Promise<OperationResult> {
    const accountId = parseId(input.accountId);
    const amount = parseAmount(input.amount);
    const key = parseKey(input.idempotencyKey);
    return this.execute('hold', key, { accountId, amount: amount.toString() }, async (tx) => {
      const account = await this.lockOne(tx, accountId);
      requireAvailable(account, amount);
      await this.ledger.changeAccount(tx, account.id, 0n, amount);
      return this.ledger.insertTransaction(tx, {
        type: TransactionType.WITHDRAWAL,
        status: TransactionStatus.HELD,
        amount,
        currency: account.currency,
        accountFromId: account.id,
        accountToId: null,
        createdAt: context.at ?? new Date(),
      });
    });
  }

  /** Records a declined withdrawal in the history. It has no effect on balances. */
  recordDeclined(input: DepositInput, context: OperationContext = {}): Promise<OperationResult> {
    const accountId = parseId(input.accountId);
    const amount = parseAmount(input.amount);
    const key = parseKey(input.idempotencyKey);
    return this.execute('declined', key, { accountId, amount: amount.toString() }, async (tx) => {
      const account = await this.lockOne(tx, accountId);
      return this.ledger.insertTransaction(tx, {
        type: TransactionType.WITHDRAWAL,
        status: TransactionStatus.FAILED,
        amount,
        currency: account.currency,
        accountFromId: account.id,
        accountToId: null,
        createdAt: context.at ?? new Date(),
      });
    });
  }

  /** Returns a completed withdrawal to the account it came from, linked to it through parent_id. */
  refund(
    input: { paymentId: string; idempotencyKey: string },
    context: OperationContext = {},
  ): Promise<OperationResult> {
    const paymentId = parseId(input.paymentId);
    const key = parseKey(input.idempotencyKey);
    return this.execute('refund', key, { paymentId }, async (tx) => {
      const payment = await this.ledger.getTransaction(tx, paymentId);
      if (
        !payment ||
        payment.type !== TransactionType.WITHDRAWAL ||
        payment.status !== TransactionStatus.COMPLETED ||
        payment.accountFromId === null
      ) {
        throw new WalletError('INVALID_STATE', 'Only a completed withdrawal can be refunded.');
      }
      const account = await this.lockOne(tx, payment.accountFromId);
      if (await this.ledger.hasRefund(tx, payment.id)) {
        throw new WalletError('INVALID_STATE', 'This payment has already been refunded.');
      }
      await this.ledger.changeAccount(tx, account.id, payment.amount, 0n);
      return this.ledger.insertTransaction(tx, {
        type: TransactionType.DEPOSIT,
        status: TransactionStatus.COMPLETED,
        amount: payment.amount,
        currency: account.currency,
        accountFromId: null,
        accountToId: account.id,
        parentId: payment.id,
        createdAt: context.at ?? new Date(),
      });
    });
  }

  // --- internals ---

  private async lockOne(tx: Tx, accountId: number): Promise<AccountRecord> {
    const [account] = await this.ledger.lockAccounts(tx, [accountId]);
    if (!account) throw notFound(accountId);
    return account;
  }

  /**
   * Runs `work` once per idempotency key. The key is claimed inside the same transaction as the money
   * movement, so "key exists" and "money moved" can never disagree.
   * - same key, same request: returns the stored transaction with `replayed: true`;
   * - same key, different request: IDEMPOTENCY_CONFLICT;
   * - a rejected operation (insufficient funds, ...) rolls the claim back, so the client may retry the key.
   */
  private execute(
    operation: string,
    key: string,
    fingerprint: Record<string, string | number>,
    work: (tx: Tx) => Promise<TransactionRecord>,
  ): Promise<OperationResult> {
    const requestHash = createHash('sha256')
      .update(JSON.stringify([operation, fingerprint]))
      .digest('hex');
    return this.uow.run(async (tx) => {
      const claimed = await this.idempotency.claim(tx, key, operation, requestHash);
      if (!claimed) {
        const stored = await this.idempotency.find(tx, key);
        if (!stored || stored.requestHash !== requestHash || stored.transactionId === null) {
          throw new WalletError(
            'IDEMPOTENCY_CONFLICT',
            'This idempotency key was already used for a different request. Use a new key for a new operation.',
          );
        }
        const transaction = await this.ledger.getTransaction(tx, stored.transactionId);
        if (!transaction) throw new Error(`Transaction ${stored.transactionId} of key ${key} is missing`);
        return { transaction, replayed: true };
      }
      const transaction = await work(tx);
      await this.idempotency.attach(tx, key, transaction.id);
      return { transaction, replayed: false };
    });
  }
}

function parseId(value: unknown): number {
  if (typeof value !== 'string' || !ID_PATTERN.test(value) || Number(value) > MAX_INT) {
    throw new WalletError('INVALID_ID', 'Account id must be a positive integer.');
  }
  return Number(value);
}

function parseKey(value: unknown): string {
  if (typeof value !== 'string' || !KEY_PATTERN.test(value)) {
    throw new WalletError(
      'INVALID_IDEMPOTENCY_KEY',
      'Idempotency key must be 1-128 characters: letters, digits and _ . : -',
    );
  }
  return value;
}

function notFound(accountId: number): WalletError {
  return new WalletError('ACCOUNT_NOT_FOUND', `Account ${accountId} does not exist.`, { accountId });
}

function requireAvailable(account: AccountRecord, amount: Cents): void {
  const available = account.balance - account.held;
  if (available < amount) {
    throw new WalletError(
      'INSUFFICIENT_FUNDS',
      `Account ${account.id} has ${formatCents(available)} ${account.currency} available, ${formatCents(amount)} requested.`,
      {
        accountId: account.id,
        available: formatCents(available),
        balance: formatCents(account.balance),
        held: formatCents(account.held),
        requested: formatCents(amount),
      },
    );
  }
}
