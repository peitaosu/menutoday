import { afterEach, describe, expect, it, vi } from "vitest";
import {
  callChatCompletionJson,
  LlmCallError,
  parseLlmJsonContent,
  readChatMessageContent
} from "./llm-chat.js";
import type { LlmConfig } from "./assistant/index.js";

const config: LlmConfig = {
  endpointUrl: "https://api.example.com/v1/chat/completions",
  apiKey: "test-key",
  model: "test-model"
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parseLlmJsonContent", () => {
  it("parses plain JSON objects", () => {
    expect(parseLlmJsonContent('{"a":1}')).toEqual({ a: 1 });
  });

  it("parses fenced JSON blocks with or without a language tag", () => {
    expect(parseLlmJsonContent('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseLlmJsonContent('```\n{"a":[1,2]}\n```')).toEqual({ a: [1, 2] });
  });

  it("throws on non-JSON content", () => {
    expect(() => parseLlmJsonContent("not json at all")).toThrow();
  });
});

describe("readChatMessageContent", () => {
  it("passes string content through", () => {
    expect(readChatMessageContent({ content: "hello" })).toBe("hello");
  });

  it("joins text parts and ignores non-text parts", () => {
    expect(
      readChatMessageContent({
        content: [
          { type: "text", text: "部分一" },
          { type: "image_url" },
          { type: "text", text: "部分二" }
        ]
      })
    ).toBe("部分一\n部分二");
  });

  it("returns empty string for missing content", () => {
    expect(readChatMessageContent(undefined)).toBe("");
    expect(readChatMessageContent({ content: null })).toBe("");
  });
});

describe("callChatCompletionJson", () => {
  it("retries once without response_format when the gateway rejects it with 400", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("response_format is not supported", { status: 400 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
          { status: 200 }
        )
      );
    vi.stubGlobal("fetch", fetchMock);

    const result = await callChatCompletionJson(config, { messages: [] }, "TEST");

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as Record<string, unknown>;
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1]![1]!.body)) as Record<string, unknown>;
    expect(firstBody.response_format).toEqual({ type: "json_object" });
    expect(secondBody.response_format).toBeUndefined();
  });

  it("does not retry when a 400 error is unrelated to response_format", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("invalid api key", { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(callChatCompletionJson(config, {}, "TEST")).rejects.toThrow(LlmCallError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("wraps HTTP failures in LlmCallError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(new Response("boom", { status: 500 }))
    );
    await expect(callChatCompletionJson(config, {}, "TEST")).rejects.toThrow(
      /TEST_REQUEST_FAILED:500/
    );
  });

  it("wraps network failures in LlmCallError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockRejectedValue(new Error("connection refused"))
    );
    await expect(callChatCompletionJson(config, {}, "TEST")).rejects.toThrow(
      /TEST_REQUEST_FAILED:500:connection refused/
    );
  });

  it("throws EMPTY_RESPONSE when the model returns no content", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({ choices: [{ message: { content: "" } }] }), {
          status: 200
        })
      )
    );
    await expect(callChatCompletionJson(config, {}, "TEST")).rejects.toThrow(
      /TEST_EMPTY_RESPONSE/
    );
  });

  it("throws when the request is not configured", async () => {
    await expect(
      callChatCompletionJson({ endpointUrl: "", apiKey: "", model: "m" }, {}, "TEST")
    ).rejects.toThrow(/TEST_NOT_CONFIGURED/);
  });
});
