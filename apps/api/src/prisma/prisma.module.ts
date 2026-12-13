import { Global, Module } from "@nestjs/common";
import { PrismaService } from "./prisma.service.js";

/** Global Prisma module exposing `PrismaService`. */
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
