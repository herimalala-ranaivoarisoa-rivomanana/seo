import { Module } from "@nestjs/common";
import { HealthController } from "./health.controller.js";

/** Health module (public probe endpoint). */
@Module({
  controllers: [HealthController],
})
export class HealthModule {}
