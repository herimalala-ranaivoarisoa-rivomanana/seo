import { Module } from "@nestjs/common";
import { EcommerceController } from "./ecommerce.controller.js";
import { EcommerceService } from "./ecommerce.service.js";

/** E-commerce SEO engine (Module 3): page classification, tailored audits, product optimizer. */
@Module({
  controllers: [EcommerceController],
  providers: [EcommerceService],
  exports: [EcommerceService],
})
export class EcommerceModule {}
