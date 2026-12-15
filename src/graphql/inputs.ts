import { Field, ID, InputType } from '@nestjs/graphql';
import { MoneyScalar } from './money.scalar';

const KEY_DESCRIPTION =
  'Client-chosen key (1-128 chars: letters, digits, _ . : -). Repeating a request with the same key and data returns the first result; the same key with different data is a conflict.';

@InputType()
export class AccountAmountInput {
  @Field(() => ID) accountId!: string;
  @Field(() => MoneyScalar) amount!: string;
  @Field({ description: KEY_DESCRIPTION }) idempotencyKey!: string;
}

@InputType()
export class TransferInput {
  @Field(() => ID) fromAccountId!: string;
  @Field(() => ID) toAccountId!: string;
  @Field(() => MoneyScalar) amount!: string;
  @Field({ description: KEY_DESCRIPTION }) idempotencyKey!: string;
}
