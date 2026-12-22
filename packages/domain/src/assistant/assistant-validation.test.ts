import { describe, expect, it } from "vitest";
import { validateAssistantProposals } from "./index.js";

const ctx = {
  userMessage: "我们不吃香菜，今晚想吃清淡的汤",
  eligibleIds: new Set(["r_soup", "r_veg"]),
  allRecipeIds: new Set(["r_soup", "r_veg", "r_secret"])
};

describe("validateAssistantProposals", () => {
  it("drops menu_draft recipe ids outside the eligible set and keeps valid ones", () => {
    const { proposals, droppedCount } = validateAssistantProposals(
      {
        menu_draft: {
          date: "2026-12-15",
          slots: { breakfast: ["r_soup"], lunch: ["r_secret"], dinner: ["r_veg"] },
          rationale: "清淡晚餐"
        },
        memory_drafts: []
      },
      ctx
    );
    expect(proposals.menu_draft?.slots).toEqual({
      breakfast: ["r_soup"],
      lunch: [],
      dinner: ["r_veg"]
    });
    expect(droppedCount).toBe(1);
  });

  it("drops the whole menu_draft when no slot item survives", () => {
    const { proposals } = validateAssistantProposals(
      {
        menu_draft: {
          date: "2026-12-15",
          slots: { breakfast: ["r_secret"], lunch: [], dinner: [] },
          rationale: "x"
        },
        memory_drafts: []
      },
      ctx
    );
    expect(proposals.menu_draft).toBeUndefined();
  });

  it("keeps swap drafts only when the replacement dish is eligible", () => {
    const kept = validateAssistantProposals(
      {
        swap_draft: {
          date: "2026-12-15",
          slot: "dinner",
          replace_recipe_id: "r_secret",
          with_recipe_id: "r_soup",
          rationale: "更清淡"
        },
        memory_drafts: []
      },
      ctx
    );
    expect(kept.proposals.swap_draft?.with_recipe_id).toBe("r_soup");

    const dropped = validateAssistantProposals(
      {
        swap_draft: {
          date: "2026-12-15",
          slot: "dinner",
          replace_recipe_id: "r_soup",
          with_recipe_id: "r_secret",
          rationale: "x"
        },
        memory_drafts: []
      },
      ctx
    );
    expect(dropped.proposals.swap_draft).toBeUndefined();
    expect(dropped.droppedCount).toBe(1);
  });

  it("nulls unknown recipe ids in log drafts instead of dropping the draft", () => {
    const { proposals } = validateAssistantProposals(
      {
        log_draft: {
          date: "2026-12-15",
          meal: "dinner",
          items: [{ name: "番茄炒蛋", recipe_id: "r_ghost", servings_eaten: 1 }]
        },
        memory_drafts: []
      },
      ctx
    );
    expect(proposals.log_draft?.items[0]?.recipe_id).toBeNull();

    const existingButFiltered = validateAssistantProposals(
      {
        log_draft: {
          date: "2026-12-15",
          meal: "dinner",
          items: [{ name: "秘制私房菜", recipe_id: "r_secret", servings_eaten: 1 }]
        },
        memory_drafts: []
      },
      ctx
    );
    expect(existingButFiltered.proposals.log_draft?.items[0]?.recipe_id).toBe("r_secret");

    const kept = validateAssistantProposals(
      {
        log_draft: {
          date: "2026-12-15",
          meal: "dinner",
          items: [{ name: "青菜汤", recipe_id: "r_veg", servings_eaten: 1 }]
        },
        memory_drafts: []
      },
      ctx
    );
    expect(kept.proposals.log_draft?.items[0]?.recipe_id).toBe("r_veg");
  });

  it("keeps only memory drafts whose evidence_quote appears verbatim in the message", () => {
    const { proposals, droppedCount } = validateAssistantProposals(
      {
        memory_drafts: [
          { content: "家里不吃香菜", evidence_quote: "不吃香菜" },
          { content: "爱吃辣", evidence_quote: "爱吃辣" }
        ]
      },
      ctx
    );
    expect(proposals.memory_drafts).toEqual([{ content: "家里不吃香菜", evidence_quote: "不吃香菜" }]);
    expect(droppedCount).toBe(1);
  });

  it("rejects the whole proposal set when any draft violates the schema", () => {
    const { proposals, droppedCount } = validateAssistantProposals(
      {
        memory_drafts: [
          { content: "家里不吃香菜", evidence_quote: "不吃香菜" },
          { content: "空证据", evidence_quote: "" }
        ]
      },
      ctx
    );
    expect(proposals.memory_drafts).toEqual([]);
    expect(droppedCount).toBe(1);
  });

  it("drops capture drafts that cannot be saved as recipes", () => {
    const droppable = validateAssistantProposals(
      {
        capture_draft: {
          recipe: { name: "无步骤菜", steps: [] },
          ingredients: [],
          ai_completed_fields: [],
          can_save_recipe: false
        },
        memory_drafts: []
      },
      ctx
    );
    expect(droppable.proposals.capture_draft).toBeUndefined();
    expect(droppable.droppedCount).toBe(1);
  });

  it("returns an empty proposal set for malformed model output", () => {
    const notObject = validateAssistantProposals("garbage", ctx);
    expect(notObject.proposals.memory_drafts).toEqual([]);
    expect(notObject.droppedCount).toBe(0);

    const wrongShape = validateAssistantProposals({ menu_draft: 42 }, ctx);
    expect(wrongShape.proposals.memory_drafts).toEqual([]);
    expect(wrongShape.droppedCount).toBe(1);
  });
});
