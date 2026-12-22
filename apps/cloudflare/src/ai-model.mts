import { ApiHttpError, type ApiContext } from "./api-http.mts";

// Port of apps/api/src/ai/language-model.provider.ts. Configuration comes from Worker secrets instead of process.env.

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

export interface LanguageModelRequest {
  history?: ConversationMessage[];
  system: string;
  user: string;
  tools?: ModelTool[];
}

export const languageModel = { provider: "openai", model: "gpt-6.2-sol" } as const;

function setting(context: ApiContext, name: string) {
  const value = context.env?.[name];
  return typeof value === "string" ? value.trim() : undefined;
}

export function openAiKey(context: ApiContext) {
  return setting(context, "OPENAI_API_KEY") || undefined;
}

export function aiSetting(context: ApiContext, name: string) {
  return setting(context, name) || undefined;
}

export function openAiEndpoint(
  context: ApiContext,
  resource: "responses" | "audio/transcriptions",
) {
  const base = new URL(setting(context, "OPENAI_BASE_URL") || "https://api.openai.com/v1");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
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

export function isLanguageModelConfigured(context: ApiContext) {
  return Boolean(openAiKey(context));
}

function unavailable(code: string, message: string) {
  return new ApiHttpError(503, code, message);
}

export async function respond(
  context: ApiContext,
  instructions: string,
  input: ModelInput[],
  tools: ModelTool[] = [],
): Promise<ModelStep> {
  const key = openAiKey(context);
  if (!key) throw unavailable("AI_NOT_CONFIGURED", "AI 服务尚未配置");
  try {
    for (const budget of [8_192, 16_384]) {
      const response = await fetch(openAiEndpoint(context, "responses"), {
        method: "POST",
        // workerd rejects `redirect: "error"` at this compatibility date; a 3xx is not ok and is rejected below.
        redirect: "manual",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: languageModel.model,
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
          for (const part of item.content as Array<Record<string, unknown>>) {
            if (part.type === "output_text" && typeof part.text === "string") text.push(part.text);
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
    throw unavailable("AI_RESPONSE_INCOMPLETE", "AI 回复超出长度限制，请缩小查询范围");
  } catch (error) {
    if (error instanceof ApiHttpError) throw error;
    throw unavailable("AI_PROVIDER_UNAVAILABLE", "AI 暂时不可用，你仍可手动记工和查看财务");
  }
}

export async function complete(context: ApiContext, request: LanguageModelRequest) {
  const step = await respond(
    context,
    request.system,
    [...(request.history ?? []), { role: "user", content: request.user }],
    request.tools,
  );
  const call = step.calls[0];
  return {
    content: step.content,
    ...(call ? { toolCall: { name: call.name, arguments: call.arguments } } : {}),
    provider: languageModel.provider,
    model: languageModel.model,
  };
}
