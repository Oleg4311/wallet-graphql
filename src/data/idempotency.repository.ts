import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Tx } from './unit-of-work';

export interface StoredKey {
  operation: string;
  requestHash: string;
  transactionId: number | null;
}

@Injectable()
export class IdempotencyRepository {
  /**
   * Tries to claim the key. The PRIMARY KEY makes this the arbiter between concurrent requests with the same
   * key: the second INSERT waits for the first transaction to finish, and then does nothing because the row
   * exists. Returns true when this call created the key.
   */
  async claim(tx: Tx, key: string, operation: string, requestHash: string): Promise<boolean> {
    const inserted = await tx.$executeRaw(Prisma.sql`
      INSERT INTO idempotency_keys (key, operation, request_hash)
      VALUES (${key}, ${operation}, ${requestHash})
      ON CONFLICT (key) DO NOTHING`);
    return inserted === 1;
  }

  async find(tx: Tx, key: string): Promise<StoredKey | null> {
    const row = await tx.idempotencyKey.findUnique({ where: { key } });
    return row
      ? { operation: row.operation, requestHash: row.requestHash, transactionId: row.transactionId }
      : null;
  }

  async attach(tx: Tx, key: string, transactionId: number): Promise<void> {
    await tx.idempotencyKey.update({ where: { key }, data: { transactionId } });
  }
}
