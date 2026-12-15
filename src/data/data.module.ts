import { Module } from '@nestjs/common';
import { IdempotencyRepository } from './idempotency.repository';
import { LedgerRepository } from './ledger.repository';
import { PrismaService } from './prisma.service';
import { ReadRepository } from './read.repository';
import { UnitOfWork } from './unit-of-work';

@Module({
  providers: [PrismaService, UnitOfWork, LedgerRepository, IdempotencyRepository, ReadRepository],
  exports: [PrismaService, UnitOfWork, LedgerRepository, IdempotencyRepository, ReadRepository],
})
export class DataModule {}
