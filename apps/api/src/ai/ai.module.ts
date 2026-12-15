import { Module } from "@nestjs/common";
import { AiController } from "./ai.controller.js";
import { LlmRouterService } from "./llm-router.service.js";
import { McpController } from "./mcp.controller.js";

/** AI module (Module 6): provider-agnostic LLM routing with encrypted credentials + MCP explorer. */
@Module({
  controllers: [AiController, McpController],
  providers: [LlmRouterService],
  exports: [LlmRouterService],
})
export class AiModule {}
