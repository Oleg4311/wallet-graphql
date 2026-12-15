import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { AppConfig } from './config';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(AppConfig);
  app.disable('x-powered-by');
  app.enableShutdownHooks();
  app.use(
    (_request: unknown, response: { setHeader(name: string, value: string): void }, next: () => void) => {
      response.setHeader('X-Replica-Id', config.replicaId);
      next();
    },
  );
  await app.listen(config.port, '0.0.0.0');
  console.log(
    `wallet-graphql replica "${config.replicaId}" listening on :${config.port} (readOnly=${config.readOnly})`,
  );
}

bootstrap().catch((error) => {
  console.error(error);
  process.exit(1);
});
