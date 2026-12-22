import type { LlmConfig } from "@menu-today/domain";

export function readLlmConfig(): LlmConfig | null {
  const endpointUrl = process.env.ASSISTANT_API_URL;
  const apiKey = process.env.ASSISTANT_API_KEY;
  const model = process.env.ASSISTANT_MODEL;
  if (!endpointUrl || !apiKey || !model) return null;
  return { endpointUrl, apiKey, model };
}

export function readVisionLlmConfig(): LlmConfig | null {
  const base = readLlmConfig();
  if (!base) return null;
  const visionModel = process.env.VISION_MODEL;
  if (!visionModel) return base;
  return { ...base, model: visionModel };
}
