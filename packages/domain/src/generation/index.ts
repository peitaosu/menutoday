import { z } from "zod";
import type { LlmConfig } from "../assistant/index.js";
import {
  callChatCompletionJson,
  LlmCallError,
  parseLlmJsonContent,
  readChatMessageContent
} from "../llm-chat.js";
import type { RecommendationCandidate } from "../recommendation/index.js";
import {
  ADULT_SODIUM_LIMIT_MG,
  PAGODA_ADULT_BASELINES,
  type GenerateMode,
  type MealSlot,
  type Season
} from "../schemas/index.js";

export type MenuLlmCaller = (body: string) => Promise<string>;

export class MenuGenerationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MenuGenerationError";
  }
}

export interface MenuCompositionContext {
  date: string;
  mode: GenerateMode;
  slots: MealSlot[];
  season: Season;
  weatherTempC: number | null;
  servingsScale: number;
  kcalTarget: number;
  adultEquivalentFactor: number;
  pantryNames: string[];
  useUpFoodNames: string[];
  activeMemories: string[];
  recentSummary: string;
}

export interface AiMenuCompositionInput {
  eligible: RecommendationCandidate[];
  pantryFoodIds: Set<string>;
  context: MenuCompositionContext;
  llmConfig: LlmConfig;
  fetchImpl?: MenuLlmCaller;
}

export interface AiMenuPick {
  candidate: RecommendationCandidate;
  reason: string;
}

export interface AiMenuCompositionResult {
  slots: Partial<Record<MealSlot, AiMenuPick[]>>;
  rationale: string;
}

const ModelPickSchema = z.object({
  recipe_id: z.string().trim().min(1).max(128),
  reason: z.string().trim().min(1).max(200)
});

const ModelCompositionSchema = z.object({
  rationale: z.string().trim().max(500).default(""),
  slots: z.object({
    breakfast: z.array(ModelPickSchema).max(4).default([]),
    lunch: z.array(ModelPickSchema).max(4).default([]),
    dinner: z.array(ModelPickSchema).max(4).default([])
  })
});

const MODE_GUIDANCE: Record<GenerateMode, string> = {
  smart:
    "选择最贴合家庭情境的菜品：权衡储藏命中、收藏、历史评分、季节与天气，优先工作日晚间能快速完成的菜",
  balanced:
    "遵循《膳食指南 2022》餐食模式：餐餐有蔬菜且深色蔬菜约占一半、餐餐有谷类；按互补的荤素 dish_role 组合适配适量动物性食物（鱼禽蛋瘦肉每天每成人 120–200 克，优先鱼类）；早餐覆盖谷薯、蔬果、动物性食物、奶豆坚果四类；午餐承担全天最多的能量（三餐约 3:4:3）；晚餐清淡少油少盐，多蒸煮炖、少炸煎；全天控制在宝塔目标与热量目标内，争取 12 种以上食物",
  random:
    "最大化食物多样：把选择分散到更多不同主料与候选池中较少做过的菜，荤菜/素菜/汤羹/主食角色跨餐轮换，同时保持餐餐有蔬菜、餐餐有谷类与宝塔目标不被破坏"
};

const COMPOSE_RULES = [
  "你是家庭菜单应用的每日菜单搭配器。",
  "请从提供的食谱资源中为每个指定餐次搭配菜品。",
  "",
  "字段契约 —— 键名必须完全一致，不得重命名、合并或新增：",
  '- "rationale"：一句简短中文，说明全天搭配思路。',
  '- "slots"：对象，按请求的餐次（"breakfast"/"lunch"/"dinner"）各给一个数组；每个数组含 1–4 个对象 { "recipe_id": string, "reason": string（中文，不超过 60 字，说明今天选这道菜的原因） }。',
  "",
  "规则：",
  "1. 只输出 JSON —— 单个 JSON 对象，不要散文，不要 markdown 代码块。",
  "2. 只能使用食谱资源中出现过的 recipe_id，绝不虚构 id。",
  "3. 同一个 recipe_id 全天不得重复出现。",
  "4. reason 用中文书写。"
].join("\n");

function buildComposeSystemPrompt(prefs: {
  mode: GenerateMode;
  kcalTarget: number;
  adultEquivalentFactor: number;
}): string {
  return [
    COMPOSE_RULES,
    "",
    "家庭偏好：",
    `- mode：${prefs.mode} —— ${MODE_GUIDANCE[prefs.mode]}`,
    `- 热量目标：每天 ${prefs.kcalTarget} 千卡`,
    `- 成人折算系数：${prefs.adultEquivalentFactor}`,
    `- 膳食宝塔目标（克，已按系数缩放）：${JSON.stringify(buildPagodaTargets(prefs.adultEquivalentFactor))}`
  ].join("\n");
}

function buildResourceAndContext(
  resourceLabel: string,
  resource: unknown[],
  context: unknown,
  instruction: string
): string {
  return [
    `[${resourceLabel}]`,
    JSON.stringify(resource),
    "",
    "[今日上下文]",
    JSON.stringify(context),
    "",
    instruction
  ].join("\n");
}

function pantryHitRatio(
  candidate: RecommendationCandidate,
  pantryFoodIds: Set<string>
): number | null {
  const uniqueFoods = Array.from(
    new Set(
      candidate.ingredients
        .filter((i) => !i.optional && i.food_id !== null)
        .map((i) => i.food_id as string)
    )
  );
  if (uniqueFoods.length === 0 || pantryFoodIds.size === 0) return null;
  const matched = uniqueFoods.filter((id) => pantryFoodIds.has(id)).length;
  return Math.round((matched / uniqueFoods.length) * 100) / 100;
}

function buildCandidatePayload(
  candidates: RecommendationCandidate[],
  pantryFoodIds: Set<string>
): unknown[] {
  return candidates.map((c) => ({
    id: c.id,
    name: c.name,
    description: c.description.slice(0, 120),
    dish_role: c.dish_role,
    cook_minutes: c.cook_minutes,
    favorite: c.favorite,
    avg_rating: c.avg_rating !== null ? Math.round(c.avg_rating * 10) / 10 : null,
    kcal_per_serving:
      c.nutrition.kcal !== null && c.servings > 0
        ? Math.round((c.nutrition.kcal / c.servings) * 10) / 10
        : null,
    sodium_mg_per_serving:
      c.nutrition.sodium_mg !== null && c.servings > 0
        ? Math.round((c.nutrition.sodium_mg / c.servings) * 10) / 10
        : null,
    pantry_hit_ratio: pantryHitRatio(c, pantryFoodIds)
  }));
}

function buildPagodaTargets(adultEquivalentFactor: number): unknown {
  const targets: Record<string, unknown> = {};
  for (const [group, base] of Object.entries(PAGODA_ADULT_BASELINES)) {
    targets[group] = {
      min_g: base.minG !== null ? Math.round(base.minG * adultEquivalentFactor) : null,
      max_g: base.maxG !== null ? Math.round(base.maxG * adultEquivalentFactor) : null
    };
  }
  targets.sodium_limit_mg = Math.round(ADULT_SODIUM_LIMIT_MG * adultEquivalentFactor);
  return targets;
}

function chatMessages(
  systemPrompt: string,
  userContent: string
): Array<{ role: string; content: string }> {
  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: userContent }
  ];
}

async function callModelJson(
  llmConfig: LlmConfig,
  body: Record<string, unknown>,
  fetchImpl?: MenuLlmCaller
): Promise<unknown> {
  if (fetchImpl) {
    let raw: string;
    try {
      raw = await fetchImpl(
        JSON.stringify({ ...body, response_format: { type: "json_object" } })
      );
    } catch (err) {
      throw new MenuGenerationError(
        `LLM_UNAVAILABLE: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    let outer: { choices?: Array<{ message?: { content?: string } }> };
    try {
      outer = JSON.parse(raw) as typeof outer;
    } catch {
      throw new MenuGenerationError("LLM_UNAVAILABLE: model response was not JSON");
    }
    const content = readChatMessageContent(outer.choices?.[0]?.message);
    if (!content) {
      throw new MenuGenerationError("LLM_UNAVAILABLE: empty model response content");
    }
    try {
      return parseLlmJsonContent(content);
    } catch {
      throw new MenuGenerationError("LLM_UNAVAILABLE: model content was not JSON");
    }
  }
  try {
    return await callChatCompletionJson(llmConfig, body, "MENU_GEN");
  } catch (err) {
    if (err instanceof LlmCallError) {
      throw new MenuGenerationError(`LLM_UNAVAILABLE: ${err.message}`);
    }
    throw err;
  }
}

export interface ValidatedMenuComposition {
  slots: Partial<Record<MealSlot, Array<{ recipe_id: string; reason: string }>>>;
  rationale: string;
}

export function validateMenuComposition(
  raw: unknown,
  ctx: { eligibleIds: Set<string>; requestedSlots: MealSlot[] }
): ValidatedMenuComposition {
  const parsed = ModelCompositionSchema.safeParse(raw);
  if (!parsed.success) {
    throw new MenuGenerationError("Model output failed schema validation.");
  }

  const eligibleIds = ctx.eligibleIds;
  const usedIds = new Set<string>();
  const slots: ValidatedMenuComposition["slots"] = {};

  for (const slot of ctx.requestedSlots) {
    const picks: Array<{ recipe_id: string; reason: string }> = [];
    for (const pick of parsed.data.slots[slot]) {
      if (!eligibleIds.has(pick.recipe_id) || usedIds.has(pick.recipe_id)) continue;
      usedIds.add(pick.recipe_id);
      picks.push({ recipe_id: pick.recipe_id, reason: pick.reason });
    }
    if (picks.length === 0) {
      throw new MenuGenerationError("Model output failed validation: empty slot.");
    }
    slots[slot] = picks;
  }

  return { slots, rationale: parsed.data.rationale };
}

export async function runAiMenuComposition(
  input: AiMenuCompositionInput
): Promise<AiMenuCompositionResult> {
  const contextPayload = {
    date: input.context.date,
    season: input.context.season,
    weather_temp_c: input.context.weatherTempC,
    servings_scale: input.context.servingsScale,
    pantry: input.context.pantryNames.slice(0, 30),
    use_up_foods: input.context.useUpFoodNames.slice(0, 20),
    memories: input.context.activeMemories.slice(0, 20),
    recent_summary: input.context.recentSummary
  };

  const rawOutput = await callModelJson(
    input.llmConfig,
    {
      model: input.llmConfig.model,
      temperature: 0,
      reasoning_effort: "none",
      messages: chatMessages(
        buildComposeSystemPrompt({
          mode: input.context.mode,
          kcalTarget: input.context.kcalTarget,
          adultEquivalentFactor: input.context.adultEquivalentFactor
        }),
        buildResourceAndContext(
          "食谱资源",
          buildCandidatePayload(input.eligible, input.pantryFoodIds),
          contextPayload,
          `请为以下餐次搭配菜品并返回 JSON：${input.context.slots.join("、")}`
        )
      )
    },
    input.fetchImpl
  );

  const result = validateMenuComposition(rawOutput, {
    eligibleIds: new Set(input.eligible.map((c) => c.id)),
    requestedSlots: input.context.slots
  });

  const candidateById = new Map(input.eligible.map((c) => [c.id, c]));
  const slots: Partial<Record<MealSlot, AiMenuPick[]>> = {};
  for (const [slot, picks] of Object.entries(result.slots)) {
    slots[slot as MealSlot] = picks.map((pick) => ({
      candidate: candidateById.get(pick.recipe_id)!,
      reason: pick.reason
    }));
  }
  return { slots, rationale: result.rationale };
}

export interface AiSwapPickInput {
  pool: RecommendationCandidate[];
  pantryFoodIds: Set<string>;
  slot: MealSlot;
  replacingDishName: string;
  otherDishNames: string[];
  mode: GenerateMode;
  date: string;
  season: Season;
  weatherTempC: number | null;
  llmConfig: LlmConfig;
  fetchImpl?: MenuLlmCaller;
}

export interface AiSwapPickResult {
  candidate: RecommendationCandidate;
  reason: string;
}

const ModelSwapPickSchema = z.object({
  recipe_id: z.string().trim().min(1).max(128),
  reason: z.string().trim().min(1).max(200)
});

const SWAP_SYSTEM_PROMPT = [
  "你为家庭每日菜单的某个餐次挑选一道替换菜品。",
  "只能从提供的食谱资源中选择。",
  "",
  "字段契约 —— 键名必须完全一致：",
  '- "recipe_id"：食谱资源中的一个 recipe_id。',
  '- "reason"：简短中文说明（不超过 60 字），为什么这道菜合适。',
  "",
  "规则：",
  "1. 只输出 JSON —— 单个 JSON 对象，不要散文，不要 markdown 代码块。",
  "2. 绝不虚构 id；绝不选择当天菜单中已出现的菜。"
].join("\n");

export async function runAiSwapPick(
  input: AiSwapPickInput
): Promise<AiSwapPickResult> {
  const contextPayload = {
    date: input.date,
    slot: input.slot,
    replacing_dish: input.replacingDishName,
    other_dishes_today: input.otherDishNames,
    season: input.season,
    weather_temp_c: input.weatherTempC
  };

  const rawOutput = await callModelJson(
    input.llmConfig,
    {
      model: input.llmConfig.model,
      temperature: 0,
      reasoning_effort: "none",
      messages: chatMessages(
        [
          SWAP_SYSTEM_PROMPT,
          "",
          "家庭偏好：",
          `- mode：${input.mode} —— ${MODE_GUIDANCE[input.mode]}`
        ].join("\n"),
        buildResourceAndContext(
          "食谱资源",
          buildCandidatePayload(input.pool, input.pantryFoodIds),
          contextPayload,
          "请从食谱资源中选出一道替换菜品并返回 JSON。"
        )
      )
    },
    input.fetchImpl
  );

  const parsed = ModelSwapPickSchema.safeParse(rawOutput);
  if (!parsed.success) {
    throw new MenuGenerationError("Model output failed schema validation.");
  }
  const candidate = input.pool.find((c) => c.id === parsed.data.recipe_id);
  if (!candidate) {
    throw new MenuGenerationError("Model output failed validation: unknown recipe id.");
  }
  return { candidate, reason: parsed.data.reason };
}
