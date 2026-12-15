import { Cents } from './money';

export enum TransactionType {
  DEPOSIT = 'DEPOSIT',
  WITHDRAWAL = 'WITHDRAWAL',
  TRANSFER = 'TRANSFER',
}

export enum TransactionStatus {
  HELD = 'HELD',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

export interface UserRecord {
  id: number;
  name: string;
}

export interface AccountRecord {
  id: number;
  userId: number;
  label: string;
  currency: string;
  /** Completed incoming minus completed outgoing. */
  balance: Cents;
  /** Outgoing money reserved by HELD transactions. */
  held: Cents;
}

export interface TransactionRecord {
  id: number;
  type: TransactionType;
  status: TransactionStatus;
  amount: Cents;
  currency: string;
  accountFromId: number | null;
  accountToId: number | null;
  parentId: number | null;
  createdAt: Date;
}

export interface MonthlyStatRecord {
  /** Calendar month in UTC, "YYYY-MM". */
  month: string;
  currency: string;
  income: Cents;
  expense: Cents;
  refunds: Cents;
  net: Cents;
  operations: number;
}

export interface OperationResult {
  transaction: TransactionRecord;
  /** True when the idempotency key had been used before and the stored result is returned. */
  replayed: boolean;
}
