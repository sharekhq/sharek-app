import { Global, Module } from '@nestjs/common';
import { LoadToolsService } from '@gitroom/nestjs-libraries/chat/load.tools.service';
import { MastraService } from '@gitroom/nestjs-libraries/chat/mastra.service';
import { toolList } from '@gitroom/nestjs-libraries/chat/tools/tool.list';
import { McpRelayService } from '@gitroom/nestjs-libraries/chat/mcp.relay.service';
import { SamyImageTool } from '@gitroom/nestjs-libraries/chat/tools/samy.image.tool';
import { SamyImageReader } from '@gitroom/nestjs-libraries/chat/samy.image.reader';
import { ChatThreadsRepository } from '@gitroom/nestjs-libraries/chat/chat.threads.repository';
import { ChatThreadsService } from '@gitroom/nestjs-libraries/chat/chat.threads.service';
import { ReadWebPageTool } from '@gitroom/nestjs-libraries/chat/tools/read.web.page.tool';
import { WebSearchTool } from '@gitroom/nestjs-libraries/chat/tools/web.search.tool';
import { BrandKitTool } from '@gitroom/nestjs-libraries/chat/tools/brand.kit.tool';
import { ConnectorToolsService } from '@gitroom/nestjs-libraries/chat/connector/connector.tools.service';

@Global()
@Module({
  // SamyImageTool, BrandKitTool and the web tools stay out of toolList, which is what every outside connection lists.
  providers: [
    MastraService,
    LoadToolsService,
    ConnectorToolsService,
    McpRelayService,
    SamyImageTool,
    BrandKitTool,
    SamyImageReader,
    ReadWebPageTool,
    WebSearchTool,
    ChatThreadsRepository,
    ChatThreadsService,
    ...toolList,
  ],
  get exports() {
    return this.providers;
  },
})
export class ChatModule {}
