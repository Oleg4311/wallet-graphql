import { Args, Int, Mutation, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import { WalletError } from '../common/errors';
import { AppConfig } from '../config';
import { WalletQueryService } from '../wallet/wallet-query.service';
import { WalletService } from '../wallet/wallet.service';
import {
  AccountRecord,
  MonthlyStatRecord,
  OperationResult,
  TransactionStatus,
  UserRecord,
} from '../wallet/types';
import { AccountAmountInput, TransferInput } from './inputs';
import {
  AccountModel,
  Direction,
  MonthlyStatModel,
  OperationPayloadModel,
  TransactionModel,
  UserModel,
} from './models';
import { MoneyScalar } from './money.scalar';

/** Reads. The GraphQL layer only maps arguments to the query service and records to the schema. */
@Resolver(() => UserModel)
export class UserResolver {
  constructor(private readonly queries: WalletQueryService) {}

  @Query(() => UserModel, {
    nullable: true,
    description: 'Exact, case-sensitive name match. Null if there is no such user.',
  })
  user(@Args('name') name: string): Promise<UserRecord | null> {
    return this.queries.userByName(name);
  }

  @Query(() => [UserModel], { description: 'Up to 100 users, oldest first. Used by the demo page.' })
  users(): Promise<UserRecord[]> {
    return this.queries.users();
  }

  @ResolveField(() => [AccountModel])
  accounts(@Parent() user: UserRecord): Promise<AccountRecord[]> {
    return this.queries.accounts(user.id);
  }

  @ResolveField(() => [MonthlyStatModel])
  monthlyStats(
    @Parent() user: UserRecord,
    @Args('currency', { type: () => String, nullable: true }) currency?: string,
  ): Promise<MonthlyStatRecord[]> {
    return this.queries.monthlyStats(user.id, currency);
  }
}

@Resolver(() => AccountModel)
export class AccountResolver {
  constructor(private readonly queries: WalletQueryService) {}

  @ResolveField('available', () => MoneyScalar)
  available(@Parent() account: AccountRecord): bigint {
    return account.balance - account.held;
  }

  @ResolveField('transactions', () => [TransactionModel])
  async transactions(
    @Parent() account: AccountRecord,
    @Args('limit', { type: () => Int, defaultValue: 20 }) limit: number,
    @Args('offset', { type: () => Int, defaultValue: 0 }) offset: number,
    @Args('status', { type: () => TransactionStatus, nullable: true }) status?: TransactionStatus,
  ): Promise<Array<TransactionModel>> {
    const rows = await this.queries.history(account.id, { limit, offset, status });
    return rows.map((row) => ({
      ...row,
      direction: row.accountToId === account.id ? Direction.IN : Direction.OUT,
    }));
  }
}

/** Writes. Each mutation is a single call into the domain service. */
@Resolver()
export class WalletMutationResolver {
  constructor(
    private readonly wallet: WalletService,
    private readonly config: AppConfig,
  ) {}

  @Mutation(() => OperationPayloadModel, { description: 'Add money to an account.' })
  deposit(@Args('input') input: AccountAmountInput): Promise<OperationResult> {
    this.assertWritable();
    return this.wallet.deposit(input);
  }

  @Mutation(() => OperationPayloadModel, {
    description: 'Take money from an account, up to its available balance.',
  })
  withdraw(@Args('input') input: AccountAmountInput): Promise<OperationResult> {
    this.assertWritable();
    return this.wallet.withdraw(input);
  }

  @Mutation(() => OperationPayloadModel, {
    description: 'Move money between two accounts that share a currency.',
  })
  transfer(@Args('input') input: TransferInput): Promise<OperationResult> {
    this.assertWritable();
    return this.wallet.transfer(input);
  }

  private assertWritable(): void {
    if (this.config.readOnly) {
      throw new WalletError(
        'READ_ONLY_MODE',
        'This is the read-only public demo. Run the project locally to try mutations (see the README).',
      );
    }
  }
}
