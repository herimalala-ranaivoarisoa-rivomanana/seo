import { Module } from "@nestjs/common";
import { WebsitesModule } from "../websites/websites.module.js";
import { ProjectsController } from "./projects.controller.js";
import { ProjectsService } from "./projects.service.js";

/** Projects module: project CRUD + nested website creation/listing. */
@Module({
  imports: [WebsitesModule],
  controllers: [ProjectsController],
  providers: [ProjectsService],
  exports: [ProjectsService],
})
export class ProjectsModule {}
