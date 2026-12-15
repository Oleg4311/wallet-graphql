import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Cents, formatCents, fromDecimalText } from '../wallet/money';
import { AccountRecord, TransactionRecord, TransactionStatus, TransactionType } from '../wallet/types';
import { Tx } from './unit-of-work';

interface LockedAccountRow {
  id: number;
  userId: number;
  label: string;
  currency: string;
  balance: string;
  held: string;
}

export interface NewTransaction {
  type: TransactionType;
  status: TransactionStatus;
  amount: Cents;
  currency: string;
  accountFromId: number | null;
  accountToId: number | null;
  parentId?: number | null;
  createdAt: Date;
}

type TransactionWithCurrencies = Prisma.TransactionGetPayload<{
  include: { accountFrom: { select: { currency: true } }; accountTo: { select: { currency: true } } };
}>;

export function toTransactionRecord(row: TransactionWithCurrencies): TransactionRecord {
  return {
    id: row.id,
    type: row.type as TransactionType,
    status: row.status as TransactionStatus,
    amount: fromDecimalText(row.amount.toFixed(2)),
    currency: (row.accountFrom ?? row.accountTo)?.currency ?? '???',
    accountFromId: row.accountFromId,
    accountToId: row.accountToId,
    parentId: row.parentId,
    createdAt: row.createdAt,
  };
}

/** Writes to accounts and the transaction history. Every method takes the caller's open transaction. */
@Injectable()
export class LedgerRepository {
  /**
   * Locks the accounts (SELECT ... FOR UPDATE) in ascending id order and returns their current state.
   * Any other transaction that wants to change one of these rows waits here until we commit or roll back,
   * so the balance we read is the balance we write against. The fixed order prevents deadlocks between
   * two transfers that touch the same pair of accounts in opposite directions.
   */
  async lockAccounts(tx: Tx, ids: number[]): Promise<AccountRecord[]> {
    const rows = await tx.$queryRaw<LockedAccountRow[]>(Prisma.sql`
      SELECT id, user_id AS "userId", label, currency, balance::text AS balance, held::text AS held
      FROM accounts
      WHERE id IN (${Prisma.join(ids)})
      ORDER BY id
      FOR UPDATE`);
    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      label: row.label,
      currency: row.currency,
      balance: fromDecimalText(row.balance),
      held: fromDecimalText(row.held),
    }));
  }

  async changeAccount(tx: Tx, accountId: number, balanceDelta: Cents, heldDelta: Cents): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE accounts
      SET balance = balance + ${formatCents(balanceDelta)}::numeric,
          held = held + ${formatCents(heldDelta)}::numeric
      WHERE id = ${accountId}`);
  }

  async insertTransaction(tx: Tx, data: NewTransaction): Promise<TransactionRecord> {
    const row = await tx.transaction.create({
      data: {
        type: data.type,
        status: data.status,
        amount: formatCents(data.amount),
        accountFromId: data.accountFromId,
        accountToId: data.accountToId,
        parentId: data.parentId ?? null,
        createdAt: data.createdAt,
      },
      include: { accountFrom: { select: { currency: true } }, accountTo: { select: { currency: true } } },
    });
    return toTransactionRecord(row);
  }

  async getTransaction(tx: Tx, id: number): Promise<TransactionRecord | null> {
    const row = await tx.transaction.findUnique({
      where: { id },
      include: { accountFrom: { select: { currency: true } }, accountTo: { select: { currency: true } } },
    });
    return row ? toTransactionRecord(row) : null;
  }

  async hasRefund(tx: Tx, paymentId: number): Promise<boolean> {
    return (await tx.transaction.count({ where: { parentId: paymentId } })) > 0;
  }
}
