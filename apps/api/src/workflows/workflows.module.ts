import { Module } from "@nestjs/common";
import { WorkflowsController } from "./workflows.controller.js";
import { WorkflowsQueueService } from "./workflows-queue.service.js";
import { WorkflowsService } from "./workflows.service.js";

/** Workflows module (Module 6): DAG engine API + HITL approval gate (ADR-005). */
@Module({
  controllers: [WorkflowsController],
  providers: [WorkflowsService, WorkflowsQueueService],
  exports: [WorkflowsService],
})
export class WorkflowsModule {}
