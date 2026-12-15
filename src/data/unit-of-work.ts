import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { WalletError } from '../common/errors';
import { PrismaService } from './prisma.service';

/** Handle of the open database transaction; passed to every repository call that must be atomic. */
export type Tx = Prisma.TransactionClient;

/**
 * Runs a function inside one PostgreSQL transaction (READ COMMITTED). Everything it writes is committed
 * together or not at all. Correctness under concurrency comes from the row locks the repositories take,
 * not from the isolation level.
 */
@Injectable()
export class UnitOfWork {
  constructor(private readonly prisma: PrismaService) {}

  async run<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(work, {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 10_000,
        timeout: 20_000,
      });
    } catch (error) {
      throw translateDatabaseError(error);
    }
  }
}

/** Turns the database constraints that guard the invariants into domain errors. */
export function translateDatabaseError(error: unknown): unknown {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const text = `${error.message} ${JSON.stringify(error.meta ?? {})}`;
    if (/22003|numeric field overflow/i.test(text)) {
      return new WalletError(
        'BALANCE_LIMIT_EXCEEDED',
        'The operation would push a balance above the supported maximum.',
      );
    }
    // The CHECK constraints on accounts are a backstop behind the explicit available-funds check.
    if (/23514|accounts_.*_check|check constraint/i.test(text)) {
      return new WalletError(
        'INSUFFICIENT_FUNDS',
        'The operation would leave the account with a negative available balance.',
      );
    }
  }
  return error;
}
