import { z } from "zod";
import type { LlmConfig } from "../assistant/index.js";
import {
  parseLlmJsonContent,
  readChatMessageContent,
  callChatCompletionJson,
  callChatCompletionContent,
  LlmCallError
} from "../llm-chat.js";
import {
  CaptureClarifyKindSchema,
  DishRoleSchema,
  type CaptureClarifyAnswer,
  type CaptureClarifyQuestion,
  type CapturePreview,
  type PhotoDescriptor,
  type RecipeStep
} from "../schemas/index.js";
import {
  canonicalizeIngredient,
  type IngredientMatcherContext
} from "./matcher.js";

export interface CaptureIntakePhoto {
  descriptor: PhotoDescriptor;
  data_url: string;
}

export interface CaptureIntake {
  url: string | null;
  display_url: string | null;
  page_text: string | null;
  text: string | null;
  photos: CaptureIntakePhoto[];
  source_raw: unknown;
}

export type CaptureLlmCaller = (body: string) => Promise<string>;

export interface RunCaptureExtractionInput {
  intake: CaptureIntake;
  matcherCtx: IngredientMatcherContext;
  llmConfig: LlmConfig;
  prior?: {
    preview: CapturePreview;
    answers: CaptureClarifyAnswer[];
  };
  fetchImpl?: CaptureLlmCaller;
}

export interface CaptureExtractionResult {
  preview: CapturePreview;
  questions: CaptureClarifyQuestion[];
}

export class CaptureExtractionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CaptureExtractionError";
  }
}

const MAX_PAGE_TEXT_CHARS = 12_000;
const MAX_TEXT_CHARS = 20_000;
const MAX_QUESTIONS = 3;

const ModelIngredientSchema = z.object({
  raw_name: z.string().trim().min(1),
  raw_amount_text: z.string().max(120).default(""),
  raw_unit: z.string().max(40).default(""),
  grams: z.number().positive().nullable().default(null),
  group_label: z.string().max(80).nullable().default(null),
  optional: z.boolean().default(false)
});

const ModelStepSchema = z.object({
  instruction: z.string().trim().min(1),
  group_label: z.string().trim().min(1).optional(),
  timer_seconds: z.int().positive().optional()
});

const ModelQuestionSchema = z.object({
  id: z.string().trim().min(1).max(64),
  kind: CaptureClarifyKindSchema,
  question: z.string().trim().min(1).max(500),
  options: z.array(z.string().trim().min(1).max(120)).max(12).optional()
});

const ModelOutputSchema = z.object({
  name: z.string().max(160).default(""),
  description: z.string().max(1000).default(""),
  dish_role: DishRoleSchema.nullable().default(null),
  prep_minutes: z.int().nonnegative().nullable().default(null),
  cook_minutes: z.int().nonnegative().nullable().default(null),
  servings: z.int().min(1).max(50).nullable().default(null),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  steps: z.array(ModelStepSchema).max(60).default([]),
  notes: z.string().max(2000).optional(),
  ingredients: z.array(ModelIngredientSchema).max(80).default([]),
  ai_completed_fields: z.array(z.string().trim().min(1).max(40)).default([]),
  questions: z.array(ModelQuestionSchema).max(10).default([])
});

type ModelOutput = z.infer<typeof ModelOutputSchema>;

const SYSTEM_PROMPT = [
  "You are the recipe extraction engine of a household menu app.",
  "From the provided page text, pasted text, and/or photos, extract exactly ONE recipe.",
  "",
  "FIELD CONTRACT — key names are exact and must not be renamed, merged, or invented:",
  '- Top level: "name" (string, the dish name; never "dish_name"/"title"/"recipe_name"), "description" (string), "dish_role" (one of "meat","vegetable","mixed","soup","staple","cold_dish","dessert","drink","condiment", or null when unknown), "prep_minutes" (integer|null), "cook_minutes" (integer|null), "servings" (integer|null), "tags" (string[]), "steps" (array), "notes" (string, optional), "ingredients" (array), "ai_completed_fields" (string[]), "questions" (array, at most 3).',
  '- steps[] items: { "instruction": string (required, no list numbering), "group_label": string (optional), "timer_seconds": integer>0 (optional) }.',
  '- ingredients[] items: { "raw_name": string (required, ingredient name as written), "raw_amount_text": string (quantity exactly as written, e.g. "300克"/"适量"/"2个"), "raw_unit": string (the unit token, e.g. "克"/"个", "" if none), "grams": number|null (only when the written amount converts to grams, else null), "group_label": string|null (subsection like 腌料/料汁), "optional": boolean }.',
  '- questions[] items: { "id": short stable string, "kind": one of "servings","dish_role","ingredient","steps","free_text", "question": string, "options": string[] (optional) }.',
  "",
  "RULES:",
  "1. Output JSON only — a single JSON object, no prose, no markdown fences.",
  "2. Preserve the source's original wording for name, ingredients, and steps.",
  "3. When the source lacks a field (steps, cook_minutes, dish_role, servings), you may fill it from your own cooking knowledge and MUST list that field's top-level key in ai_completed_fields.",
  "4. When critical information is missing or ambiguous, ask instead of guessing: add up to 3 questions. Never fabricate ingredient amounts; unconvertible amounts keep the original text in raw_amount_text with grams null.",
  "",
  "EXAMPLE OUTPUT:",
  '{"name":"西红柿炒鸡蛋","description":"","dish_role":"mixed","prep_minutes":10,"cook_minutes":5,"servings":2,"tags":["家常"],"steps":[{"instruction":"鸡蛋打散，热油炒熟盛出"},{"instruction":"下西红柿炒软，回锅鸡蛋翻匀"}],"ingredients":[{"raw_name":"西红柿","raw_amount_text":"200克","raw_unit":"克","grams":200,"group_label":null,"optional":false},{"raw_name":"鸡蛋","raw_amount_text":"3个","raw_unit":"个","grams":null,"group_label":null,"optional":false}],"ai_completed_fields":["servings"],"questions":[]}'
].join("\n");

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n…[截断]`;
}

function buildUserContent(
  intake: CaptureIntake,
  prior?: RunCaptureExtractionInput["prior"]
): string | Array<Record<string, unknown>> {
  const sections: string[] = [];
  if (intake.page_text) {
    sections.push(
      `[网页正文 ${intake.display_url ?? intake.url ?? ""}]\n${truncate(intake.page_text, MAX_PAGE_TEXT_CHARS)}`
    );
  }
  if (intake.text) {
    sections.push(`[用户文本]\n${truncate(intake.text, MAX_TEXT_CHARS)}`);
  }
  if (prior) {
    sections.push(
      `[当前提取结果]\n${JSON.stringify(prior.preview)}`,
      `[用户澄清回答]\n${prior.answers.map((a) => `${a.id}: ${a.answer}`).join("\n")}`
    );
  }
  sections.push("请提取菜谱并按系统指令返回 JSON。配料名称、用量与步骤尽量保留原文。");

  if (intake.photos.length === 0) {
    return sections.join("\n\n");
  }

  return [
    ...sections.map((text) => ({ type: "text", text })),
    ...intake.photos.map((photo) => ({
      type: "image_url",
      image_url: { url: photo.data_url, detail: "original" }
    }))
  ];
}

function chatMessages(
  systemPrompt: string,
  userContent: string | Array<Record<string, unknown>>
): Array<{ role: string; content: string | Array<Record<string, unknown>> }> {
  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: userContent }
  ];
}

function parseModelEnvelope(raw: string): unknown {
  let outer: { choices?: Array<{ message?: { content?: string } }> };
  try {
    outer = JSON.parse(raw) as typeof outer;
  } catch {
    throw new CaptureExtractionError("Model response was not JSON.");
  }
  const content = readChatMessageContent(outer.choices?.[0]?.message);
  if (!content) {
    throw new CaptureExtractionError("Empty model response content.");
  }
  try {
    return parseLlmJsonContent(content);
  } catch {
    throw new CaptureExtractionError("Model content was not JSON.");
  }
}

function wrapLlmCallError(err: unknown): unknown {
  if (err instanceof LlmCallError) {
    return new CaptureExtractionError(`LLM_UNAVAILABLE: ${err.message}`);
  }
  return err;
}

async function callModelJson(
  llmConfig: LlmConfig,
  body: Record<string, unknown>,
  fetchImpl?: CaptureLlmCaller
): Promise<unknown> {
  if (fetchImpl) {
    const raw = await fetchImpl(
      JSON.stringify({ ...body, response_format: { type: "json_object" } })
    );
    return parseModelEnvelope(raw);
  }
  try {
    return await callChatCompletionJson(llmConfig, body, "CAPTURE");
  } catch (err) {
    throw wrapLlmCallError(err);
  }
}

async function callModelContent(
  llmConfig: LlmConfig,
  body: Record<string, unknown>,
  fetchImpl?: CaptureLlmCaller
): Promise<unknown> {
  if (fetchImpl) {
    const raw = await fetchImpl(JSON.stringify(body));
    return parseModelEnvelope(raw);
  }
  try {
    return await callChatCompletionContent(llmConfig, body, "CAPTURE_SEARCH");
  } catch (err) {
    throw wrapLlmCallError(err);
  }
}

function toSteps(steps: Array<z.infer<typeof ModelStepSchema>>): RecipeStep[] {
  return steps.map((step, idx) => ({
    step_no: idx + 1,
    group_label: step.group_label,
    instruction: step.instruction,
    timer_seconds: step.timer_seconds
  }));
}

export function mapModelOutputToPreview(
  model: ModelOutput,
  sourceName: string | null,
  sourceUrl: string | null,
  sourceRaw: unknown,
  matcherCtx: IngredientMatcherContext
): CapturePreview {
  const steps = toSteps(model.steps);
  const aiCompleted = new Set(model.ai_completed_fields);
  if (model.dish_role === null) aiCompleted.add("dish_role");
  if (model.servings === null) aiCompleted.add("servings");
  if (model.cook_minutes === null && aiCompleted.has("steps")) {
    aiCompleted.add("cook_minutes");
  }

  return {
    recipe: {
      name: model.name,
      description: model.description,
      dish_role: model.dish_role,
      prep_minutes: model.prep_minutes,
      cook_minutes: model.cook_minutes,
      servings: model.servings,
      seasons: [],
      tags: model.tags,
      steps,
      notes: model.notes,
      photos: [],
      source_name: sourceName,
      source_url: sourceUrl,
      source_raw: sourceRaw
    },
    ingredients: model.ingredients.map((ing) => canonicalizeIngredient(ing, matcherCtx)),
    ai_completed_fields: Array.from(aiCompleted).sort(),
    can_save_recipe:
      model.name.length > 0 &&
      steps.length >= 1 &&
      model.dish_role !== null &&
      model.servings !== null
  };
}


export async function runCaptureExtraction(
  input: RunCaptureExtractionInput
): Promise<CaptureExtractionResult> {
  const rawOutput = await callModelJson(input.llmConfig, {
    model: input.llmConfig.model,
    temperature: 0,
    reasoning_effort: "none",
    messages: chatMessages(SYSTEM_PROMPT, buildUserContent(input.intake, input.prior))
  }, input.fetchImpl);
  const parsed = ModelOutputSchema.safeParse(rawOutput);
  if (!parsed.success) {
    throw new CaptureExtractionError("Model output failed schema validation.");
  }

  const sourceName = input.intake.display_url
    ? new URL(input.intake.display_url).hostname
    : input.intake.photos.length > 0 && !input.intake.text
      ? "照片识别"
      : "手动粘贴";
  const preview = mapModelOutputToPreview(
    parsed.data,
    sourceName,
    input.intake.display_url ?? input.intake.url ?? null,
    input.intake.source_raw,
    input.matcherCtx
  );

  return {
    preview,
    questions: parsed.data.questions.slice(0, MAX_QUESTIONS)
  };
}

export const CaptureSearchProposalSchema = z.object({
  candidates: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(160),
        url: z.string().trim().url(),
        source_name: z.string().trim().min(1).max(80)
      })
    )
    .max(3)
    .default([])
});

export type CaptureSearchProposal = z.infer<typeof CaptureSearchProposalSchema>;

const SEARCH_SYSTEM_PROMPT = [
  "You help a household app find authentic Chinese recipe pages for a dish name.",
  "Use your web_search tool to find real, currently reachable public recipe pages.",
  "",
  "FIELD CONTRACT — key names are exact and must not be renamed:",
  '- "candidates": array of 1 to 3 objects { "title": string (the page title), "url": string (absolute https:// URL of a real recipe page found via web search), "source_name": string (site name) }. Empty array when the search found nothing usable.',
  "",
  "RULES:",
  "1. Output JSON only — a single JSON object, no prose, no markdown fences.",
  "2. Never rename keys. Only return URLs that actually appeared in your web search results.",
  "",
  "EXAMPLE OUTPUT:",
  '{"candidates":[{"title":"鱼香肉丝的做法","url":"https://www.xiachufang.com/recipe/1045543/","source_name":"下厨房"}]}'
].join("\n");

export async function proposeCaptureSearch(
  query: string,
  llmConfig: LlmConfig,
  fetchImpl?: CaptureLlmCaller
): Promise<CaptureSearchProposal> {
  const rawProposal = await callModelContent(llmConfig, {
    model: llmConfig.model,
    max_tokens: 2000,
    reasoning_effort: "none",
    messages: [
      {
        role: "user",
        content: `${SEARCH_SYSTEM_PROMPT}\n\n菜名：${query}`
      }
    ],
    tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }]
  }, fetchImpl);
  const parsed = CaptureSearchProposalSchema.safeParse(rawProposal);
  if (!parsed.success) {
    throw new CaptureExtractionError("Search proposal failed schema validation.");
  }
  return parsed.data;
}

export interface FetchedCapturePage {
  title: string;
  url: string;
  display_url: string;
  page_text: string;
  source_raw: unknown;
}

const SUMMARIZE_SYSTEM_PROMPT = [
  "You summarize recipes for a household menu app from the fetched recipe page texts provided.",
  "The page texts are the source of truth; you are summarizing them, not inventing.",
  "",
  "FIELD CONTRACT — key names are exact and must not be renamed, merged, or invented:",
  '- "recipes": array of 1 to 3 recipe objects. Each follows this exact contract:',
  '  { "name": string (the dish name, never "dish_name"/"title"), "description": string, "dish_role": one of "meat","vegetable","mixed","soup","staple","cold_dish","dessert","drink","condiment", or null, "prep_minutes": integer|null, "cook_minutes": integer|null, "servings": integer|null, "tags": string[], "steps": array, "notes": string (optional), "ingredients": array, "ai_completed_fields": string[], "questions": [] }.',
  '- steps[] items: { "instruction": string (required, no list numbering), "group_label": string (optional), "timer_seconds": integer>0 (optional) }.',
  '- ingredients[] items: { "raw_name": string, "raw_amount_text": string (e.g. "250克"/"适量"), "raw_unit": string, "grams": number|null, "group_label": string|null, "optional": boolean }.',
  "",
  "RULES:",
  "1. Output JSON only — a single JSON object, no prose, no markdown fences.",
  "2. The same dish often exists in genuinely different versions (e.g. 家常版 vs 餐馆版, 辣 vs 不辣). When the sources describe meaningfully distinct versions, summarize EACH as its own recipe; use tags to distinguish them (e.g. 家常版 / 餐馆版). When sources describe one version, return exactly one recipe.",
  "3. Preserve the sources' original wording for name, ingredients, and steps.",
  "4. Fill a field from your own cooking knowledge ONLY when no source provides it, and MUST list that field's top-level key in that recipe's ai_completed_fields.",
  "5. Never invent ingredient amounts that contradict the sources; unknown amounts keep the original text with grams null.",
  "",
  "EXAMPLE OUTPUT:",
  '{"recipes":[{"name":"鱼香肉丝","description":"经典川菜","dish_role":"mixed","prep_minutes":15,"cook_minutes":10,"servings":2,"tags":["川菜"],"steps":[{"instruction":"里脊切丝，加盐料酒淀粉上浆"}],"ingredients":[{"raw_name":"猪里脊","raw_amount_text":"250克","raw_unit":"克","grams":250,"group_label":null,"optional":false}],"ai_completed_fields":["servings"],"questions":[]}]}'
].join("\n");

export interface SummarizeRecipeInput {
  query: string;
  pages: FetchedCapturePage[];
  matcherCtx: IngredientMatcherContext;
  llmConfig: LlmConfig;
  fetchImpl?: CaptureLlmCaller;
}

export async function summarizeRecipesFromSources(
  input: SummarizeRecipeInput
): Promise<CapturePreview[]> {
  const sections = input.pages.map(
    (page) =>
      `[来源 ${page.display_url} · ${page.title}]\n${truncate(page.page_text, MAX_PAGE_TEXT_CHARS)}`
  );
  sections.push(
    `目标菜名：${input.query}`,
    "请综合以上来源总结菜谱：来源描述出多种明显不同的做法时，分别总结为多份菜谱并用 tags 区分；只有一种做法时返回一份。严格按系统指令返回 JSON；来源未覆盖的字段才允许用烹饪知识补全并列入该菜谱的 ai_completed_fields。"
  );

  const rawOutput = await callModelJson(input.llmConfig, {
    model: input.llmConfig.model,
    temperature: 0,
    reasoning_effort: "none",
    messages: chatMessages(SUMMARIZE_SYSTEM_PROMPT, sections.join("\n\n"))
  }, input.fetchImpl);
  const parsed = MultiRecipeOutputSchema.safeParse(rawOutput);
  if (!parsed.success) {
    throw new CaptureExtractionError("Recipe summary failed schema validation.");
  }

  const hosts = Array.from(
    new Set(input.pages.map((p) => new URL(p.display_url).hostname))
  );
  const sourceRaw = {
    sources: input.pages.map((p) => ({ url: p.display_url, payload: p.source_raw }))
  };
  return parsed.data.recipes
    .filter((recipe) => recipe.name.length > 0)
    .map((recipe) =>
      mapModelOutputToPreview(
        recipe,
        hosts.join("、"),
        input.pages[0]!.display_url,
        sourceRaw,
        input.matcherCtx
      )
    );
}

const MultiRecipeOutputSchema = z.object({
  recipes: z.array(ModelOutputSchema).min(1).max(3)
});

const KNOWLEDGE_SYSTEM_PROMPT = [
  "You produce a recipe purely from your own cooking knowledge for a household menu app.",
  "This runs only when no public recipe page could be fetched, so you are the source.",
  "",
  "FIELD CONTRACT — key names are exact and must not be renamed, merged, or invented:",
  '- Top level: "name" (string, never "dish_name"/"title"), "description" (string), "dish_role" (one of "meat","vegetable","mixed","soup","staple","cold_dish","dessert","drink","condiment", or null), "prep_minutes" (integer|null), "cook_minutes" (integer|null), "servings" (integer|null), "tags" (string[]), "steps" (array), "notes" (string, optional), "ingredients" (array), "ai_completed_fields" (string[]), "questions" (array, empty here).',
  '- steps[] items: { "instruction": string (required, no list numbering), "group_label": string (optional), "timer_seconds": integer>0 (optional) }.',
  '- ingredients[] items: { "raw_name": string, "raw_amount_text": string (e.g. "250克"/"适量"), "raw_unit": string, "grams": number|null, "group_label": string|null, "optional": boolean }.',
  "",
  "RULES:",
  "1. Output JSON only — a single JSON object, no prose, no markdown fences.",
  "2. Everything you supply is from your own knowledge: list every top-level field you supplied in ai_completed_fields (e.g. [\"steps\",\"ingredients\",\"servings\"]).",
  "3. Use realistic Chinese home-kitchen amounts and canonical ingredient names.",
  "",
  "EXAMPLE OUTPUT:",
  '{"name":"鱼香肉丝","description":"经典川菜","dish_role":"mixed","prep_minutes":15,"cook_minutes":10,"servings":2,"tags":["川菜"],"steps":[{"instruction":"里脊切丝，加盐料酒淀粉上浆"},{"instruction":"调碗汁，热油滑炒肉丝，下配菜翻匀"}],"ingredients":[{"raw_name":"猪里脊","raw_amount_text":"250克","raw_unit":"克","grams":250,"group_label":null,"optional":false}],"ai_completed_fields":["steps","ingredients","cook_minutes","servings"],"questions":[]}'
].join("\n");

export async function generateKnowledgeDraft(
  query: string,
  matcherCtx: IngredientMatcherContext,
  llmConfig: LlmConfig,
  fetchImpl?: CaptureLlmCaller
): Promise<CapturePreview> {
  const rawOutput = await callModelJson(llmConfig, {
    model: llmConfig.model,
    temperature: 0,
    reasoning_effort: "none",
    messages: chatMessages(KNOWLEDGE_SYSTEM_PROMPT, `菜名：${query}`)
  }, fetchImpl);
  const parsed = ModelOutputSchema.safeParse(rawOutput);
  if (!parsed.success) {
    throw new CaptureExtractionError("Knowledge draft failed schema validation.");
  }
  return mapModelOutputToPreview(
    parsed.data,
    "AI 知识",
    null,
    null,
    matcherCtx
  );
}
