import { Injectable, ServiceUnavailableException } from "@nestjs/common";

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
}

export type ModelTool = {
  type: "function";
  function: { name: string; description: string; parameters: object };
};

type ModelItem = { type: string; [key: string]: unknown };
export type ModelInput = ConversationMessage | ModelItem;
export type ModelCall = { id: string; name: string; arguments: unknown };
export type ModelStep = { items: ModelItem[]; calls: ModelCall[]; content: string };

interface LanguageModelRequest {
  history?: ConversationMessage[];
  system: string;
  user: string;
  tools?: ModelTool[];
}

export function openAiKey() {
  return process.env.OPENAI_API_KEY?.trim();
}

export function openAiEndpoint(resource: "responses" | "audio/transcriptions") {
  const base = new URL(process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1");
  const local = ["localhost", "127.0.0.1", "[::1]", "sub2api"].includes(base.hostname);
  if (
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    (base.protocol !== "https:" && (base.protocol !== "http:" || !local))
  ) {
    throw new Error("Invalid OpenAI gateway URL");
  }
  const path = base.pathname.replace(/\/+$/, "");
  base.pathname = `${path.endsWith("/v1") ? path : `${path}/v1`}/${resource}`;
  return base.toString();
}

@Injectable()
export class OpenAiLanguageModelProvider {
  readonly provider = "openai";
  readonly model = "gpt-6.2-sol";

  isConfigured() {
    return Boolean(openAiKey());
  }

  async complete(request: LanguageModelRequest) {
    const step = await this.respond(
      request.system,
      [...(request.history ?? []), { role: "user", content: request.user }],
      request.tools,
    );
    const call = step.calls[0];
    return {
      content: step.content,
      ...(call ? { toolCall: { name: call.name, arguments: call.arguments } } : {}),
      provider: this.provider,
      model: this.model,
    };
  }

  async respond(
    instructions: string,
    input: ModelInput[],
    tools: ModelTool[] = [],
  ): Promise<ModelStep> {
    const key = openAiKey();
    if (!key)
      throw new ServiceUnavailableException({
        code: "AI_NOT_CONFIGURED",
        messageZh: "AI 服务尚未配置",
      });
    try {
      for (const budget of [8_192, 16_384]) {
        const response = await fetch(openAiEndpoint("responses"), {
          method: "POST",
          redirect: "error",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: this.model,
            instructions,
            input,
            store: false,
            include: ["reasoning.encrypted_content"],
            reasoning: { effort: "medium" },
            max_output_tokens: budget,
            ...(tools.length
              ? {
                  tools: tools.map(({ function: tool }) => ({
                    type: "function",
                    ...tool,
                    strict: false,
                  })),
                  parallel_tool_calls: false,
                }
              : {}),
          }),
          signal: AbortSignal.timeout(45_000),
        });
        if (!response.ok) throw new Error("OpenAI response rejected");
        const payload = (await response.json()) as {
          status?: string;
          incomplete_details?: { reason?: string };
          output?: ModelItem[];
        };
        if (
          payload.status === "incomplete" &&
          payload.incomplete_details?.reason === "max_output_tokens"
        )
          continue;
        if (payload.status !== "completed" || !Array.isArray(payload.output))
          throw new Error("OpenAI response incomplete");
        const calls: ModelCall[] = [];
        const text: string[] = [];
        for (const item of payload.output) {
          if (item.type === "function_call") {
            if (
              typeof item.name !== "string" ||
              typeof item.arguments !== "string" ||
              typeof item.call_id !== "string"
            ) {
              throw new Error("OpenAI tool call invalid");
            }
            calls.push({
              id: item.call_id,
              name: item.name,
              arguments: JSON.parse(item.arguments) as unknown,
            });
          } else if (item.type === "message" && Array.isArray(item.content)) {
            for (const part of item.content) {
              if (part.type === "output_text" && typeof part.text === "string")
                text.push(part.text);
              if (part.type === "refusal" && typeof part.refusal === "string")
                text.push(part.refusal);
            }
          }
        }
        const content = text.join("\n").trim();
        if (calls.length > 1 || (!calls.length && !content))
          throw new Error("OpenAI response invalid");
        return { items: payload.output, calls, content };
      }
      throw new ServiceUnavailableException({
        code: "AI_RESPONSE_INCOMPLETE",
        messageZh: "AI 回复超出长度限制，请缩小查询范围",
      });
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException({
        code: "AI_PROVIDER_UNAVAILABLE",
        messageZh: "AI 暂时不可用，你仍可手动记工和查看财务",
      });
    }
  }
}
