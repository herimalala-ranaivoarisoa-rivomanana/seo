import { Module } from "@nestjs/common";
import { AgentsController } from "./agents.controller.js";
import { AgentsQueueService } from "./agents-queue.service.js";
import { AgentsService } from "./agents.service.js";

/** Agents module (Module 6): 7 specialized SEO agents, execution trigger/trace. */
@Module({
  controllers: [AgentsController],
  providers: [AgentsService, AgentsQueueService],
  exports: [AgentsService],
})
export class AgentsModule {}
