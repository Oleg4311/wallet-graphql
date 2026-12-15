import { CustomScalar, Scalar } from '@nestjs/graphql';
import { GraphQLError, Kind, ValueNode } from 'graphql';
import { formatCents } from '../wallet/money';

const NOT_A_STRING =
  'Money must be a string such as "80.50"; JSON numbers are rejected because they lose precision.';

function reject(): never {
  throw new GraphQLError(NOT_A_STRING, { extensions: { code: 'INVALID_AMOUNT' } });
}

/**
 * Amounts cross the API as strings ("80.50"), never as JSON numbers. On input the scalar only insists on a
 * string; the domain does the strict parsing so it can return a precise error. On output the value is an
 * integer count of cents rendered with exactly two decimals.
 */
@Scalar('Money')
export class MoneyScalar implements CustomScalar<string, string | bigint> {
  description = 'Decimal amount as a string with up to two fraction digits, for example "80.50".';

  parseValue(value: unknown): string {
    return typeof value === 'string' ? value : reject();
  }

  parseLiteral(ast: ValueNode): string {
    return ast.kind === Kind.STRING ? ast.value : reject();
  }

  serialize(value: unknown): string {
    if (typeof value === 'bigint') return formatCents(value);
    throw new GraphQLError('Money values must be produced from integer cents.');
  }
}
