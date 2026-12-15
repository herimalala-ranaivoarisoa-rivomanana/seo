import { randomUUID } from "node:crypto";
import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { createSeoMcpServers } from "@seo/mcp";
import { z } from "zod";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";

const mcpCallSchema = z
  .object({
    arguments: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

/**
 * MCP Tools Explorer API (Module 6): lists every registered internal MCP tool
 * with its Zod-derived JSON Schema, scope and required permissions, and
 * executes tools interactively under the caller's RBAC permissions.
 */
@ApiTags("mcp")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class McpController {
  @Get("mcp/tools")
  @RequirePermissions("agent:read")
  @ApiOperation({ summary: "All registered MCP tools with input schemas, scopes and required permissions" })
  listTools() {
    const servers = createSeoMcpServers();
    const byServer = [
      { server: "seo-crawler-mcp", tools: servers.crawler },
      { server: "seo-gsc-mcp", tools: servers.gsc },
      { server: "seo-keyword-mcp", tools: servers.keyword },
      { server: "seo-cms-mcp", tools: servers.cms },
      { server: "seo-analytics-mcp", tools: servers.analytics },
    ].map(({ server, tools }) => ({
      server,
      tools: tools.toolDefinitions().map((tool) => ({
        name: tool.name,
        description: tool.description,
        scope: tool.scope,
        requiredPermissions: tool.requiredPermissions,
        inputSchema: tool.inputJsonSchema,
      })),
    }));
    return { servers: byServer, totalTools: byServer.reduce((sum, s) => sum + s.tools.length, 0) };
  }

  @Post("mcp/tools/:toolName/call")
  @RequirePermissions("agent:execute")
  @ApiOperation({ summary: "Execute one MCP tool interactively (RBAC + Zod validation enforced; write tools audited)" })
  async callTool(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("toolName") toolName: string,
    @Body(zodPipe(mcpCallSchema)) body: z.infer<typeof mcpCallSchema>,
  ) {
    const ctx = requireContext(organization, user);
    const servers = createSeoMcpServers();
    const result = await servers.combined.callTool(toolName, body.arguments ?? {}, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.userId,
      permissions: ctx.organization.permissions,
      idempotencyKey: `mcp-explorer-${toolName}-${randomUUID()}`,
    });
    return { tool: toolName, ...result };
  }
}
