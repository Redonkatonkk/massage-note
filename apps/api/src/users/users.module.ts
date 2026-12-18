import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { UsersController } from "./users.controller.js";
import { AccountDeletionService } from "./account-deletion.service.js";
import { UsersService } from "./users.service.js";

@Module({
  imports: [AuthModule],
  controllers: [UsersController],
  providers: [UsersService, AccountDeletionService],
})
export class UsersModule {}
