import { Module } from "@nestjs/common";
import { SaasController } from "./saas.controller.js";
import { SaasService } from "./saas.service.js";

/** SaaS SEO engine (Module 3): page kinds, intent mapping, cannibalization/gap detection. */
@Module({
  controllers: [SaasController],
  providers: [SaasService],
  exports: [SaasService],
})
export class SaasModule {}
