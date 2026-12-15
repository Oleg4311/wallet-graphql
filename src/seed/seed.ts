import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../data/prisma.service';
import { OperationResult } from '../wallet/types';
import { WalletModule } from '../wallet/wallet.module';
import { WalletService } from '../wallet/wallet.service';
import { DEMO_STEPS, DEMO_USERS } from './demo-data';

/**
 * Loads the fictional demo data. Safe to run any number of times, also concurrently:
 *  - users and accounts are inserted with ON CONFLICT DO NOTHING on their unique keys;
 *  - every step goes through WalletService with a fixed idempotency key, so a second run replays
 *    the stored result instead of moving money again.
 * Ids are never inserted by hand, so the SERIAL sequences stay ahead of the data.
 */
async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WalletModule, { logger: ['error', 'warn'] });
  const prisma = app.get(PrismaService);
  const wallet = app.get(WalletService);

  const accountIds = new Map<string, number>();
  for (const user of DEMO_USERS) {
    await prisma.$executeRaw(
      Prisma.sql`INSERT INTO users (name) VALUES (${user.name}) ON CONFLICT (name) DO NOTHING`,
    );
    const row = await prisma.user.findUniqueOrThrow({ where: { name: user.name } });
    for (const account of user.accounts) {
      await prisma.$executeRaw(Prisma.sql`
        INSERT INTO accounts (user_id, label, currency) VALUES (${row.id}, ${account.label}, ${account.currency})
        ON CONFLICT (user_id, label) DO NOTHING`);
      const created = await prisma.account.findUniqueOrThrow({
        where: { userId_label: { userId: row.id, label: account.label } },
      });
      accountIds.set(`${user.name}/${account.label}`, created.id);
    }
  }
  const idOf = ([user, label]: readonly [string, string]): string => {
    const id = accountIds.get(`${user}/${label}`);
    if (id === undefined) throw new Error(`Unknown demo account ${user}/${label}`);
    return String(id);
  };

  const transactionIdByKey = new Map<string, number>();
  let applied = 0;
  let alreadyThere = 0;
  for (const step of DEMO_STEPS) {
    const context = { at: new Date(step.at) };
    let result: OperationResult;
    switch (step.kind) {
      case 'deposit':
        result = await wallet.deposit(
          { accountId: idOf(step.account), amount: step.amount, idempotencyKey: step.key },
          context,
        );
        break;
      case 'withdraw':
        result = await wallet.withdraw(
          { accountId: idOf(step.account), amount: step.amount, idempotencyKey: step.key },
          context,
        );
        break;
      case 'hold':
        result = await wallet.placeHold(
          { accountId: idOf(step.account), amount: step.amount, idempotencyKey: step.key },
          context,
        );
        break;
      case 'declined':
        result = await wallet.recordDeclined(
          { accountId: idOf(step.account), amount: step.amount, idempotencyKey: step.key },
          context,
        );
        break;
      case 'transfer':
        result = await wallet.transfer(
          {
            fromAccountId: idOf(step.from),
            toAccountId: idOf(step.to),
            amount: step.amount,
            idempotencyKey: step.key,
          },
          context,
        );
        break;
      case 'refund': {
        const paymentId = transactionIdByKey.get(step.payment);
        if (paymentId === undefined)
          throw new Error(`Refund ${step.key} refers to unknown payment ${step.payment}`);
        result = await wallet.refund({ paymentId: String(paymentId), idempotencyKey: step.key }, context);
        break;
      }
    }
    transactionIdByKey.set(step.key, result.transaction.id);
    if (result.replayed) alreadyThere++;
    else applied++;
  }

  console.log(`Seed finished: ${applied} operations applied, ${alreadyThere} already present.`);
  await app.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
