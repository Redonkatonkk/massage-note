import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import {
  aiMessageSchema,
  confirmAiPreviewSchema,
  storeAiTurnSchema,
  uuidSchema,
} from "@massage-note/contracts";
import type { Request, Response } from "express";
import { CurrentUser } from "../auth/current-user.decorator.js";
import { SessionAuthGuard } from "../auth/session-auth.guard.js";
import type { AuthenticatedUser } from "../auth/auth.types.js";
import { parseRequest } from "../common/zod-request.js";
import { AiService } from "./ai.service.js";
import { voiceSegmentMaxBytes } from "./speech-to-text.provider.js";
import { StoreChatService } from "./store-chat.service.js";
import {
  storeChatConfirmInput,
  storeChatImportInput,
  storeChatLocale,
  storeChatOpenInput,
} from "./store-chat-values.js";

async function readVoiceRecording(
  request: Request,
  maximumBytes: number,
  limitError: { code: string; messageZh: string },
) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += buffer.length;
    if (size > maximumBytes) throw new BadRequestException(limitError);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function voiceLocale(acceptLanguage: string | undefined) {
  return acceptLanguage?.toLowerCase().startsWith("en") ? "en-US" : "zh-CN";
}

@Controller("stores/:storeId/ai")
@UseGuards(SessionAuthGuard)
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly chat: StoreChatService,
  ) {}

  @Get("conversations")
  conversations(@CurrentUser() user: AuthenticatedUser, @Param("storeId") storeId: string) {
    return this.chat.list(user, parseRequest(uuidSchema, storeId));
  }

  @Post("conversations")
  openConversation(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Body() body: unknown,
  ) {
    const { startNew } = parseRequest(storeChatOpenInput, body);
    return this.chat.open(user, parseRequest(uuidSchema, storeId), startNew);
  }

  @Get("conversations/:conversationId")
  chatHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("conversationId") id: string,
    @Query("before") before: unknown,
  ) {
    return this.chat.history(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(uuidSchema, id),
      parseRequest(uuidSchema.optional(), before),
    );
  }

  @Post("conversations/:conversationId/select")
  selectConversation(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("conversationId") id: string,
  ) {
    return this.chat.select(user, parseRequest(uuidSchema, storeId), parseRequest(uuidSchema, id));
  }

  @Post("conversations/:conversationId/messages")
  chatMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("conversationId") id: string,
    @Body() body: unknown,
  ) {
    return this.chat.message(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(uuidSchema, id),
      parseRequest(storeAiTurnSchema, body),
    );
  }

  @Post("conversations/:conversationId/previews/:previewId/confirm")
  confirmStoreAction(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("conversationId") id: string,
    @Param("previewId") previewId: string,
    @Body() body: unknown,
  ) {
    const input = parseRequest(storeChatConfirmInput, body);
    return this.chat.resolve(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(uuidSchema, id),
      parseRequest(uuidSchema, previewId),
      "confirm",
      input.locale,
      input.confirmName,
    );
  }

  @Delete("conversations/:conversationId/previews/:previewId")
  cancelStoreAction(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("conversationId") id: string,
    @Param("previewId") previewId: string,
    @Query("locale") locale: unknown,
  ) {
    return this.chat.resolve(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(uuidSchema, id),
      parseRequest(uuidSchema, previewId),
      "cancel",
      parseRequest(storeChatLocale, locale),
    );
  }

  @Post("conversations/:conversationId/import-completed")
  async chatImportCompleted(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("conversationId") id: string,
    @Body() body: unknown,
  ) {
    const { previewId, locale } = parseRequest(storeChatImportInput, body);
    await this.chat.importCompleted(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(uuidSchema, id),
      previewId,
      locale,
    );
    return { recorded: true };
  }

  @Post("work/messages")
  workMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Body() body: unknown,
  ) {
    return this.ai.workMessage(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(aiMessageSchema, body),
    );
  }

  @Post("finance/messages")
  financeMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Body() body: unknown,
  ) {
    return this.ai.financeMessage(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(aiMessageSchema, body),
    );
  }

  @Post("work/transcribe")
  async transcribe(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Headers("content-type") contentType: string | undefined,
    @Headers("accept-language") acceptLanguage: string | undefined,
    @Req() request: Request,
  ) {
    const mediaType = contentType?.split(";", 1)[0]?.trim().toLowerCase();
    if (!mediaType || !["audio/mp4", "video/mp4", "audio/m4a", "audio/x-m4a"].includes(mediaType)) {
      throw new BadRequestException({
        code: "AUDIO_TYPE_UNSUPPORTED",
        messageZh: "录音必须使用浏览器 MP4/AAC 格式",
      });
    }
    const store = parseRequest(uuidSchema, storeId);
    const audio = await readVoiceRecording(request, 8 * 1024 * 1024, {
      code: "AUDIO_TOO_LARGE",
      messageZh: "录音不能超过 8 MB 或 60 秒",
    });
    return this.ai.transcribe(user, store, audio, voiceLocale(acceptLanguage));
  }

  @Post("work/transcribe-segment")
  async transcribeSegment(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Headers("content-type") contentType: string | undefined,
    @Headers("accept-language") acceptLanguage: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (contentType?.split(";", 1)[0]?.trim().toLowerCase() !== "audio/wav") {
      throw new BadRequestException({
        code: "AUDIO_SEGMENT_UNSUPPORTED",
        messageZh: "录音片段必须使用 WAV 格式",
      });
    }
    const store = parseRequest(uuidSchema, storeId);
    const audio = await readVoiceRecording(request, voiceSegmentMaxBytes, {
      code: "AUDIO_SEGMENT_TOO_LARGE",
      messageZh: "单个录音片段不能超过 6 秒",
    });
    const abort = new AbortController();
    const cancel = () => abort.abort();
    response.once("close", cancel);
    if (response.destroyed) cancel();
    try {
      return await this.ai.transcribe(user, store, audio, voiceLocale(acceptLanguage), {
        signal: abort.signal,
      });
    } finally {
      response.off("close", cancel);
    }
  }

  @Get("previews/:previewId")
  getPreview(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("previewId") previewId: string,
  ) {
    return this.ai.getPreview(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(uuidSchema, previewId),
    );
  }

  @Post("previews/:previewId/confirm")
  confirmPreview(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("previewId") previewId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    parseRequest(confirmAiPreviewSchema, body);
    return this.ai.confirmPreview(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(uuidSchema, previewId),
      response.locals.requestId as string,
    );
  }

  @Delete("previews/:previewId")
  cancelPreview(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("previewId") previewId: string,
  ) {
    return this.ai.cancelPreview(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(uuidSchema, previewId),
    );
  }
}
