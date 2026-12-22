import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAiLanguageModelProvider } from "../src/ai/language-model.provider.js";

const provider = new OpenAiLanguageModelProvider();
const functionCall = {
  type: "function_call",
  name: "read",
  call_id: "call_1",
  arguments: '{"date":"2026-12-02"}',
};
const message = { type: "message", content: [{ type: "output_text", text: "Done." }] };
const instructions = "The tool reads store data.";
const input = [{ role: "user" as const, content: "Look up the date." }];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("OpenAI Responses provider", () => {
  it("sends the official model, complete input and one function call at a time", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetch = vi.fn(async () => Response.json({ status: "completed", output: [functionCall] }));
    vi.stubGlobal("fetch", fetch);
    const result = await provider.respond(instructions, input, [
      {
        type: "function",
        function: { name: "read", description: "Read", parameters: { type: "object" } },
      },
    ]);
    expect(result.calls).toEqual([
      { id: "call_1", name: "read", arguments: { date: "2026-12-02" } },
    ]);
    expect(fetch).toHaveBeenCalledWith(
      "https://api.openai.com/v1/responses",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
        body: expect.any(String),
      }),
    );
    const request = (fetch.mock.calls as unknown as Array<[string, RequestInit]>)[0]![1];
    expect(JSON.parse(request.body as string)).toMatchObject({
      model: "gpt-6.2-sol",
      store: false,
      input,
      instructions,
      parallel_tool_calls: false,
      tools: [{ type: "function", name: "read", strict: false }],
    });
  });

  it("retries a truncated answer without accepting incomplete tool arguments", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          status: "incomplete",
          incomplete_details: { reason: "max_output_tokens" },
          output: [functionCall],
        }),
      )
      .mockResolvedValueOnce(Response.json({ status: "completed", output: [message] }));
    vi.stubGlobal("fetch", fetch);
    expect(await provider.respond(instructions, input)).toMatchObject({
      content: "Done.",
      calls: [],
    });
    expect(
      fetch.mock.calls.map(([, request]) => JSON.parse(request.body).max_output_tokens),
    ).toEqual([8_192, 16_384]);
  });

  it("omits the upstream error body from authentication failures", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ error: "test-key" }, { status: 401 })),
    );
    await expect(provider.respond(instructions, input)).rejects.toMatchObject({
      response: { code: "AI_PROVIDER_UNAVAILABLE" },
    });
  });
});

it("sends a gateway key only to its configured Responses endpoint", async () => {
  vi.stubEnv("OPENAI_API_KEY", "gateway-test-key");
  vi.stubEnv("OPENAI_BASE_URL", "https://gateway.example/v1/");
  const fetch = vi
    .fn()
    .mockResolvedValue(Response.json({ status: "completed", output: [message] }));
  vi.stubGlobal("fetch", fetch);
  await expect(provider.respond(instructions, input)).resolves.toMatchObject({ content: "Done." });
  expect(fetch).toHaveBeenCalledWith(
    "https://gateway.example/v1/responses",
    expect.objectContaining({
      redirect: "error",
      headers: expect.objectContaining({ Authorization: "Bearer gateway-test-key" }),
    }),
  );
  vi.stubEnv("OPENAI_BASE_URL", "http://gateway.example/v1");
  await expect(provider.respond(instructions, input)).rejects.toMatchObject({
    response: { code: "AI_PROVIDER_UNAVAILABLE" },
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});
