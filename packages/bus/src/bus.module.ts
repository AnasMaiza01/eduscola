import { Global, Module } from '@nestjs/common';
import { MESSAGE_TRANSPORT } from '@eduscola/contracts';
import { ConfigService } from './config.service';
import { RequestContextService } from './request-context.service';
import { LoggerService } from './logger.service';
import { EventBus } from './event-bus.service';
import { InMemoryTransport } from './in-memory.transport';
import { NatsTransport } from './nats.transport';

/**
 * The communication layer, packaged so BOTH the gateway and core services can
 * import it without importing each other. Every provider here is transport-level
 * infrastructure: the bus, the concrete transport (in-memory or NATS), the
 * ambient request context, structured logging, and config.
 *
 * This is the seam that makes gateway and core independently deployable — they
 * share only this client library + @eduscola/contracts, and talk exclusively
 * over the transport it provides.
 */
@Global()
@Module({
  providers: [
    ConfigService,
    RequestContextService,
    LoggerService,
    EventBus,
    {
      provide: MESSAGE_TRANSPORT,
      inject: [ConfigService],
      useFactory: async (config: ConfigService) => {
        const transport =
          config.transport === 'nats' ? new NatsTransport(config.natsUrl) : new InMemoryTransport();
        await transport.start();
        return transport;
      },
    },
  ],
  exports: [ConfigService, RequestContextService, LoggerService, EventBus, MESSAGE_TRANSPORT],
})
export class BusModule {}
