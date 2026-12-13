import { Global, Module } from "@nestjs/common";
import { APP_CONFIG, loadConfig } from "./configuration.js";

/**
 * Global configuration module: exposes the parsed `AppConfig` under the
 * `APP_CONFIG` token to every feature module (auth, guards, …).
 */
@Global()
@Module({
  providers: [{ provide: APP_CONFIG, useFactory: () => loadConfig() }],
  exports: [APP_CONFIG],
})
export class ConfigModule {}
