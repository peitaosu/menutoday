import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  DishRoleSchema,
  getHouseholdDate,
  NutritionEstimateSchema,
  RecipeCreateInputSchema,
  SettingsPayloadSchema
} from "./index.js";

describe("domain Zod v4 schemas", () => {
  it("uses the household calendar day across midnight and daylight saving changes", () => {
    const instant = new Date("2026-12-31T16:00:00Z");
    expect(getHouseholdDate("Asia/Shanghai", instant)).toBe("2027-01-01");
    expect(getHouseholdDate("America/Los_Angeles", instant)).toBe("2026-12-31");
    expect(getHouseholdDate("America/Los_Angeles", new Date("2026-07-01T07:00:00Z"))).toBe("2026-07-01");
  });

  it("validates default settings and rejects invalid IANA timezones", () => {
    expect(DEFAULT_SETTINGS.timezone).toBe("Asia/Shanghai");
    expect(DEFAULT_SETTINGS.avoid_days).toBe(14);
    expect(DEFAULT_SETTINGS.memory_enabled).toBe(false);

    const bad = SettingsPayloadSchema.safeParse({
      ...DEFAULT_SETTINGS,
      timezone: "Mars/Olympus_Mons"
    });
    expect(bad.success).toBe(false);
  });

  it("enforces at least one step on saved recipes", () => {
    const emptySteps = RecipeCreateInputSchema.safeParse({
      name: "空步骤测试菜",
      dish_role: "vegetable",
      payload: { steps: [] }
    });
    expect(emptySteps.success).toBe(false);

    const valid = RecipeCreateInputSchema.safeParse({
      name: "清炒时蔬",
      dish_role: "vegetable",
      payload: { steps: [{ step_no: 1, instruction: "大火快炒两分钟" }] }
    });
    expect(valid.success).toBe(true);
  });

  it("supports null nutrition values and all DishRole values", () => {
    expect(DishRoleSchema.options).toHaveLength(9);
    const partial = NutritionEstimateSchema.parse({
      complete: false,
      label: "部分估算",
      coverage_ratio: 0.5,
      servings_basis: 2,
      kcal: 320,
      protein_g: null,
      carbs_g: null,
      fat_g: null,
      sodium_mg: null,
      missing_ingredients: ["秘制酱料"],
      sources: []
    });
    expect(partial.protein_g).toBeNull();
  });
});
