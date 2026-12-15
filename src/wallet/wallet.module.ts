import { Module } from '@nestjs/common';
import { DataModule } from '../data/data.module';
import { WalletQueryService } from './wallet-query.service';
import { WalletService } from './wallet.service';

@Module({
  imports: [DataModule],
  providers: [WalletService, WalletQueryService],
  exports: [WalletService, WalletQueryService, DataModule],
})
export class WalletModule {}
