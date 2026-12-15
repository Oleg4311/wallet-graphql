import { Field, GraphQLISODateTime, ID, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { TransactionStatus, TransactionType } from '../wallet/types';
import { MoneyScalar } from './money.scalar';

export enum Direction {
  IN = 'IN',
  OUT = 'OUT',
}

registerEnumType(TransactionType, { name: 'TransactionType' });
registerEnumType(TransactionStatus, {
  name: 'TransactionStatus',
  description:
    'HELD reserves funds (lowers available, not balance); COMPLETED moves money; FAILED is a declined attempt with no effect.',
});
registerEnumType(Direction, { name: 'Direction' });

@ObjectType('Transaction')
export class TransactionModel {
  @Field(() => ID) id!: number;
  @Field(() => TransactionType) type!: TransactionType;
  @Field(() => TransactionStatus) status!: TransactionStatus;
  @Field(() => MoneyScalar) amount!: bigint;
  @Field() currency!: string;
  @Field(() => ID, { nullable: true }) accountFromId!: number | null;
  @Field(() => ID, { nullable: true }) accountToId!: number | null;
  @Field(() => ID, { nullable: true, description: 'For a refund: the payment it reverses.' }) parentId!:
    number | null;
  @Field(() => GraphQLISODateTime) createdAt!: Date;
  @Field(() => Direction, {
    nullable: true,
    description: 'Relative to the account the history was read from; null in mutation results.',
  })
  direction?: Direction | null;
}

@ObjectType('MonthlyStat')
export class MonthlyStatModel {
  @Field({ description: 'Calendar month in UTC, YYYY-MM.' }) month!: string;
  @Field() currency!: string;
  @Field(() => MoneyScalar, {
    description: 'Completed money received from outside the user, excluding refunds.',
  })
  income!: bigint;
  @Field(() => MoneyScalar, { description: 'Completed money sent outside the user.' }) expense!: bigint;
  @Field(() => MoneyScalar, { description: 'Money returned by refunds of earlier payments.' })
  refunds!: bigint;
  @Field(() => MoneyScalar, { description: 'income + refunds - expense.' }) net!: bigint;
  @Field(() => Int) operations!: number;
}

@ObjectType('Account')
export class AccountModel {
  @Field(() => ID) id!: number;
  @Field() label!: string;
  @Field() currency!: string;
  @Field(() => MoneyScalar, { description: 'Completed incoming minus completed outgoing.' }) balance!: bigint;
  @Field(() => MoneyScalar, { description: 'Funds reserved by HELD transactions.' }) held!: bigint;
  @Field(() => MoneyScalar, { description: 'balance - held: what can be spent right now.' })
  available!: bigint;
  @Field(() => [TransactionModel], { description: 'Newest first.' }) transactions!: TransactionModel[];
}

@ObjectType('User')
export class UserModel {
  @Field(() => ID) id!: number;
  @Field() name!: string;
  @Field(() => [AccountModel]) accounts!: AccountModel[];
  @Field(() => [MonthlyStatModel], { description: 'One row per month and currency, newest first.' })
  monthlyStats!: MonthlyStatModel[];
}

@ObjectType('OperationPayload')
export class OperationPayloadModel {
  @Field(() => TransactionModel) transaction!: TransactionModel;
  @Field({
    description: 'True when this idempotency key had already been used and the stored result is returned.',
  })
  replayed!: boolean;
}
