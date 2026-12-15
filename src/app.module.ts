import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Global, Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloServerPluginLandingPageLocalDefault } from '@apollo/server/plugin/landingPage/default';
import { AppConfig } from './config';
import { DemoController } from './demo/demo.controller';
import { formatError } from './graphql/format-error';
import { MoneyScalar } from './graphql/money.scalar';
import { AccountResolver, UserResolver, WalletMutationResolver } from './graphql/wallet.resolvers';
import { HealthController } from './health.controller';
import { WalletModule } from './wallet/wallet.module';

@Global()
@Module({ providers: [AppConfig], exports: [AppConfig] })
class ConfigModule {}

@Module({
  imports: [
    ConfigModule,
    WalletModule,
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      path: '/graphql',
      autoSchemaFile: true,
      sortSchema: true,
      playground: false,
      introspection: true,
      includeStacktraceInErrorResponses: false,
      formatError,
      plugins: [ApolloServerPluginLandingPageLocalDefault({ embed: true, footer: false })],
    }),
  ],
  controllers: [HealthController, DemoController],
  providers: [MoneyScalar, UserResolver, AccountResolver, WalletMutationResolver],
})
export class AppModule {}
