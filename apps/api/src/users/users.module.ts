import { Module } from "@nestjs/common";
import { UsersService } from "./users.service";

/** Users domain module (profile + persistence helpers). */
@Module({
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
