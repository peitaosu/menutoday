import {
  AssistantProposalSetSchema,
  CapturePreviewSchema,
  type AssistantChatResponse,
  type AssistantJoinPoint,
  type AssistantProposalSet,
  type Season
} from "../schemas/index.js";
import type { RecommendationCandidate } from "../recommendation/index.js";
import {
  callChatCompletionJson,
  LlmCallError,
  parseLlmJsonContent,
  readChatMessageContent
} from "../llm-chat.js";

export interface LlmConfig {
  endpointUrl: string;
  apiKey: string;
  model: string;
}

export interface AssistantTurnInput {
  message: string;
  contextDate: string;
  joinPoint: AssistantJoinPoint;
  activeMemories: string[];
  recentSummary: string;
  pantryNames: string[];
  season: Season;
  weatherTempC: number | null;
  eligibleCandidates: RecommendationCandidate[];
  allRecipeIds: Set<string>;
  llmConfig: LlmConfig;
  fetchImpl?: (body: string) => Promise<string>;
}

export function validateAssistantProposals(
  raw: unknown,
  ctx: {
    userMessage: string;
    eligibleIds: Set<string>;
    allRecipeIds: Set<string>;
  }
): { proposals: AssistantProposalSet; droppedCount: number } {
  let droppedCount = 0;
  const empty: AssistantProposalSet = { memory_drafts: [] };

  if (!raw || typeof raw !== "object") {
    return { proposals: empty, droppedCount: 0 };
  }

  const parsed = AssistantProposalSetSchema.safeParse(raw);
  if (!parsed.success) {
    return { proposals: empty, droppedCount: 1 };
  }

  const input = parsed.data;
  const result: AssistantProposalSet = { memory_drafts: [] };

  if (input.menu_draft) {
    const validSlots = {
      breakfast: input.menu_draft.slots.breakfast.filter((id) => {
        if (ctx.eligibleIds.has(id)) return true;
        droppedCount += 1;
        return false;
      }),
      lunch: input.menu_draft.slots.lunch.filter((id) => {
        if (ctx.eligibleIds.has(id)) return true;
        droppedCount += 1;
        return false;
      }),
      dinner: input.menu_draft.slots.dinner.filter((id) => {
        if (ctx.eligibleIds.has(id)) return true;
        droppedCount += 1;
        return false;
      })
    };
    const total =
      validSlots.breakfast.length +
      validSlots.lunch.length +
      validSlots.dinner.length;
    if (total > 0) {
      result.menu_draft = {
        date: input.menu_draft.date,
        slots: validSlots,
        rationale: input.menu_draft.rationale
      };
    }
  }

  if (input.swap_draft) {
    if (ctx.eligibleIds.has(input.swap_draft.with_recipe_id)) {
      result.swap_draft = input.swap_draft;
    } else {
      droppedCount += 1;
    }
  }

  if (input.capture_draft) {
    const capCheck = CapturePreviewSchema.safeParse(input.capture_draft);
    if (capCheck.success && capCheck.data.can_save_recipe) {
      result.capture_draft = capCheck.data;
    } else {
      droppedCount += 1;
    }
  }

  if (input.log_draft) {
    result.log_draft = {
      date: input.log_draft.date,
      meal: input.log_draft.meal,
      items: input.log_draft.items.map((item) => ({
        ...item,
        recipe_id:
          item.recipe_id && ctx.allRecipeIds.has(item.recipe_id)
            ? item.recipe_id
            : null
      }))
    };
  }

  for (const mem of input.memory_drafts) {
    if (
      mem.evidence_quote.length > 0 &&
      ctx.userMessage.includes(mem.evidence_quote)
    ) {
      result.memory_drafts.push(mem);
    } else {
      droppedCount += 1;
    }
  }

  return { proposals: result, droppedCount };
}

export async function runAssistantTurn(
  input: AssistantTurnInput
): Promise<AssistantChatResponse> {
  const boundedCandidates = input.eligibleCandidates.slice(0, 20);
  const eligibleIds = new Set(boundedCandidates.map((c) => c.id));

  const systemPrompt = [
    "You are 饭搭子, a household meal assistant.",
    "Return strict JSON: { \"reply\": string, \"proposals\": { \"menu_draft\"?: ..., \"swap_draft\"?: ..., \"log_draft\"?: ..., \"memory_drafts\": [{ \"content\": string, \"evidence_quote\": string }] } }.",
    "Use ONLY recipe IDs from the provided eligible_candidates list.",
    "Every memory_draft.evidence_quote MUST appear verbatim in the user message."
  ].join(" ");

  const contextPayload = {
    date: input.contextDate,
    join_point: input.joinPoint,
    season: input.season,
    weather_temp_c: input.weatherTempC,
    pantry: input.pantryNames.slice(0, 30),
    memories: input.activeMemories.slice(0, 20),
    recent_summary: input.recentSummary,
    eligible_candidates: boundedCandidates.map((c) => ({
      id: c.id,
      name: c.name,
      dish_role: c.dish_role,
      cook_minutes: c.cook_minutes,
      kcal: c.nutrition.kcal,
      sodium_mg: c.nutrition.sodium_mg
    }))
  };

  const requestBody = {
    model: input.llmConfig.model,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: `Context:\n${JSON.stringify(contextPayload)}\n\nMessage:\n${input.message}`
      }
    ]
  };

  let rawOutput: unknown;
  try {
    if (input.fetchImpl) {
      let rawText: string;
      try {
        rawText = await input.fetchImpl(
          JSON.stringify({
            ...requestBody,
            response_format: { type: "json_object" }
          })
        );
      } catch (err) {
        throw new Error(
          `LLM_UNAVAILABLE: ${err instanceof Error ? err.message : String(err)}`
        );
      }
      let outer: { choices?: Array<{ message?: { content?: string } }> };
      try {
        outer = JSON.parse(rawText) as typeof outer;
      } catch {
        throw new Error("LLM_UNAVAILABLE: model response was not JSON");
      }
      const content = readChatMessageContent(outer.choices?.[0]?.message);
      if (!content) {
        throw new Error("LLM_UNAVAILABLE: empty model response content");
      }
      try {
        rawOutput = parseLlmJsonContent(content);
      } catch {
        throw new Error("LLM_UNAVAILABLE: model content was not JSON");
      }
    } else {
      rawOutput = await callChatCompletionJson(
        input.llmConfig,
        requestBody,
        "ASSISTANT"
      );
    }
  } catch (err) {
    if (err instanceof LlmCallError) {
      throw new Error(`LLM_UNAVAILABLE: ${err.message}`);
    }
    throw err;
  }

  const parsed = (rawOutput ?? {}) as {
    reply?: string;
    proposals?: unknown;
  };

  const validated = validateAssistantProposals(parsed.proposals ?? {}, {
    userMessage: input.message,
    eligibleIds,
    allRecipeIds: input.allRecipeIds
  });

  return {
    reply:
      typeof parsed.reply === "string" && parsed.reply.trim()
        ? parsed.reply.trim()
        : "已整理建议，请在下方确认。",
    proposals: validated.proposals,
    dropped_proposals_count: validated.droppedCount
  };
}
