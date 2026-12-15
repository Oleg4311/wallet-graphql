import { Injectable } from '@nestjs/common';
import { ReadRepository } from '../data/read.repository';
import { AccountRecord, MonthlyStatRecord, TransactionRecord, TransactionStatus, UserRecord } from './types';

export const MAX_PAGE_SIZE = 200;
export const MAX_USERS = 100;

/** The read side: thin, but it owns paging limits so the GraphQL layer stays free of rules. */
@Injectable()
export class WalletQueryService {
  constructor(private readonly reads: ReadRepository) {}

  userByName(name: string): Promise<UserRecord | null> {
    return this.reads.findUserByName(name);
  }

  users(): Promise<UserRecord[]> {
    return this.reads.listUsers(MAX_USERS);
  }

  accounts(userId: number): Promise<AccountRecord[]> {
    return this.reads.listAccounts(userId);
  }

  history(
    accountId: number,
    page: { limit: number; offset: number; status?: TransactionStatus | null },
  ): Promise<TransactionRecord[]> {
    return this.reads.listTransactions(accountId, {
      limit: Math.min(Math.max(page.limit, 1), MAX_PAGE_SIZE),
      offset: Math.max(page.offset, 0),
      status: page.status ?? undefined,
    });
  }

  monthlyStats(userId: number, currency?: string | null): Promise<MonthlyStatRecord[]> {
    return this.reads.monthlyStats(userId, currency ? currency.toUpperCase() : undefined);
  }

  ping(): Promise<void> {
    return this.reads.ping();
  }
}
