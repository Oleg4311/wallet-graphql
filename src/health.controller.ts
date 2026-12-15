import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { AppConfig } from './config';
import { WalletQueryService } from './wallet/wallet-query.service';

@Controller('health')
export class HealthController {
  constructor(
    private readonly queries: WalletQueryService,
    private readonly config: AppConfig,
  ) {}

  /** Liveness plus a real round trip to PostgreSQL; used by Docker healthchecks and the load balancer. */
  @Get()
  async check(): Promise<{ status: 'ok'; replica: string; readOnly: boolean }> {
    try {
      await this.queries.ping();
    } catch {
      throw new ServiceUnavailableException({
        status: 'database unavailable',
        replica: this.config.replicaId,
      });
    }
    return { status: 'ok', replica: this.config.replicaId, readOnly: this.config.readOnly };
  }
}
