import type { LlmConfig } from "./assistant/index.js";

export interface ChatCompletionMessage {
  content?: string | Array<{ type: string; text?: string }> | null;
}

export function readChatMessageContent(
  message: ChatCompletionMessage | undefined
): string {
  const content = message?.content;
  if (!content) return "";
  if (typeof content === "string") return content;
  return content
    .filter((part) => part.type === "text" && part.text)
    .map((part) => part.text!)
    .join("\n");
}

export function parseLlmJsonContent(content: string): unknown {
  const trimmed = content.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const jsonText = fenced ? fenced[1]!.trim() : trimmed;
  return JSON.parse(jsonText) as unknown;
}

export class LlmCallError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmCallError";
  }
}

async function postChatCompletion(
  config: LlmConfig,
  body: string,
  errorPrefix: string
): Promise<string> {
  if (!config.endpointUrl || !config.apiKey) {
    throw new LlmCallError(`${errorPrefix}_NOT_CONFIGURED`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 40_000);
  let response: Response;
  try {
    response = await fetch(config.endpointUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`
      },
      body,
      signal: controller.signal
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new LlmCallError(`${errorPrefix}_REQUEST_FAILED:500:${message}`);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new LlmCallError(
      `${errorPrefix}_REQUEST_FAILED:${response.status}:${errText.slice(0, 200)}`
    );
  }

  let data: {
    choices?: Array<{ message?: ChatCompletionMessage }>;
  };
  try {
    data = (await response.json()) as typeof data;
  } catch {
    throw new LlmCallError(`${errorPrefix}_REQUEST_FAILED:500:non-JSON response`);
  }
  const content = readChatMessageContent(data.choices?.[0]?.message);
  if (!content) {
    throw new LlmCallError(`${errorPrefix}_EMPTY_RESPONSE`);
  }
  return content;
}

export async function callChatCompletionJson(
  config: LlmConfig,
  body: Record<string, unknown>,
  errorPrefix: string
): Promise<unknown> {
  let content: string;
  try {
    content = await postChatCompletion(
      config,
      JSON.stringify({ ...body, response_format: { type: "json_object" } }),
      errorPrefix
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (
      !/REQUEST_FAILED:(400|422):/.test(message) ||
      !/response_format|json_object/i.test(message)
    ) {
      throw err;
    }
    const { response_format: _removed, ...rest } = body;
    content = await postChatCompletion(
      config,
      JSON.stringify(rest),
      errorPrefix
    );
  }
  try {
    return parseLlmJsonContent(content);
  } catch {
    throw new LlmCallError(`${errorPrefix}_EMPTY_RESPONSE`);
  }
}

export async function callChatCompletionContent(
  config: LlmConfig,
  body: Record<string, unknown>,
  errorPrefix: string
): Promise<unknown> {
  const content = await postChatCompletion(config, JSON.stringify(body), errorPrefix);
  try {
    return parseLlmJsonContent(content);
  } catch {
    throw new LlmCallError(`${errorPrefix}_EMPTY_RESPONSE`);
  }
}
