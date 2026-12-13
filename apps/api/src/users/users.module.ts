import { Module } from "@nestjs/common";
import { UsersService } from "./users.service.js";

/** Users domain module (profile + persistence helpers). */
@Module({
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
