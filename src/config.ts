import { Injectable } from '@nestjs/common';

/** Runtime settings read once from the environment. */
@Injectable()
export class AppConfig {
  readonly port = Number(process.env.PORT ?? 3000);
  /** Which replica handled a request; exposed in the X-Replica-Id header. */
  readonly replicaId = process.env.REPLICA_ID ?? 'local';
  /** The public demo rejects mutations. */
  readonly readOnly = (process.env.READ_ONLY ?? 'false').toLowerCase() === 'true';
}
