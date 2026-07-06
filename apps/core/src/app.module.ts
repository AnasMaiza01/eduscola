import { Module } from '@nestjs/common';
import { PlatformModule } from './platform.module';

/**
 * Application composition root. In Phase 1 it is just the platform. Business
 * plugins are NOT imported here — they are registered at runtime through
 * PluginRuntime, which is exactly what keeps core free of business logic.
 */
@Module({
  imports: [PlatformModule],
})
export class AppModule {}
