import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { fromDecimalText } from '../wallet/money';
import {
  AccountRecord,
  MonthlyStatRecord,
  TransactionRecord,
  TransactionStatus,
  UserRecord,
} from '../wallet/types';
import { toTransactionRecord } from './ledger.repository';
import { PrismaService } from './prisma.service';

interface StatRow {
  month: string;
  currency: string;
  income: string;
  expense: string;
  refunds: string;
  operations: number;
}

/** Read-only queries behind the GraphQL query side. */
@Injectable()
export class ReadRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findUserByName(name: string): Promise<UserRecord | null> {
    return this.prisma.user.findUnique({ where: { name }, select: { id: true, name: true } });
  }

  async listUsers(limit: number): Promise<UserRecord[]> {
    return this.prisma.user.findMany({
      orderBy: { id: 'asc' },
      take: limit,
      select: { id: true, name: true },
    });
  }

  async listAccounts(userId: number): Promise<AccountRecord[]> {
    const rows = await this.prisma.account.findMany({ where: { userId }, orderBy: { id: 'asc' } });
    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      label: row.label,
      currency: row.currency,
      balance: fromDecimalText(row.balance.toFixed(2)),
      held: fromDecimalText(row.held.toFixed(2)),
    }));
  }

  async listTransactions(
    accountId: number,
    page: { limit: number; offset: number; status?: TransactionStatus },
  ): Promise<TransactionRecord[]> {
    const rows = await this.prisma.transaction.findMany({
      where: {
        OR: [{ accountFromId: accountId }, { accountToId: accountId }],
        ...(page.status ? { status: page.status } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: page.limit,
      skip: page.offset,
      include: { accountFrom: { select: { currency: true } }, accountTo: { select: { currency: true } } },
    });
    return rows.map(toTransactionRecord);
  }

  /**
   * One row per calendar month (UTC) and currency, over every account the user owns.
   * Only COMPLETED transactions count. Each transaction is looked at from the user's side ("legs"):
   * a transfer between two of the user's own accounts is neither income nor expense and is left out.
   * Money coming back through a refund (parent_id set) is reported as `refunds`, not as income.
   */
  async monthlyStats(userId: number, currency?: string): Promise<MonthlyStatRecord[]> {
    const currencyFilter = currency ? Prisma.sql`AND a.currency = ${currency}` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<StatRow[]>(Prisma.sql`
      WITH legs AS (
        SELECT t.created_at, a.currency, t.amount, 'IN' AS dir, t.parent_id, other.user_id AS other_user
        FROM transactions t
        JOIN accounts a ON a.id = t.account_to_id AND a.user_id = ${userId}
        LEFT JOIN accounts other ON other.id = t.account_from_id
        WHERE t.status = 'COMPLETED' ${currencyFilter}
        UNION ALL
        SELECT t.created_at, a.currency, t.amount, 'OUT' AS dir, t.parent_id, other.user_id AS other_user
        FROM transactions t
        JOIN accounts a ON a.id = t.account_from_id AND a.user_id = ${userId}
        LEFT JOIN accounts other ON other.id = t.account_to_id
        WHERE t.status = 'COMPLETED' ${currencyFilter}
      )
      SELECT to_char(date_trunc('month', created_at AT TIME ZONE 'UTC'), 'YYYY-MM') AS month,
             currency,
             COALESCE(SUM(amount) FILTER (WHERE dir = 'IN' AND parent_id IS NULL), 0)::text AS income,
             COALESCE(SUM(amount) FILTER (WHERE dir = 'OUT' AND parent_id IS NULL), 0)::text AS expense,
             COALESCE(SUM(amount) FILTER (WHERE dir = 'IN' AND parent_id IS NOT NULL), 0)::text AS refunds,
             COUNT(*)::int AS operations
      FROM legs
      WHERE other_user IS DISTINCT FROM ${userId}
      GROUP BY 1, 2
      ORDER BY 1 DESC, 2`);
    return rows.map((row) => {
      const income = fromDecimalText(row.income);
      const expense = fromDecimalText(row.expense);
      const refunds = fromDecimalText(row.refunds);
      return {
        month: row.month,
        currency: row.currency.trim(),
        income,
        expense,
        refunds,
        net: income + refunds - expense,
        operations: row.operations,
      };
    });
  }

  async ping(): Promise<void> {
    await this.prisma.$queryRaw`SELECT 1`;
  }
}
