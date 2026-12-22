import type Database from "better-sqlite3";

export interface HybridSearchOptions {
  query?: string;
  dishRole?: string;
  tag?: string;
  season?: string;
  maxCookMinutes?: number;
  favorite?: boolean;
  mealEligible?: boolean;
  cursor?: string;
  limit?: number;
  ownerUserIds?: string[];
}

export interface SearchRecipeRow {
  id: string;
  updated_at: string;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function splitTokens(query: string): string[] {
  return query
    .trim()
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}

function codePointLength(value: string): number {
  return Array.from(value).length;
}

export function searchRecipeIds(
  sqlite: Database.Database,
  options: HybridSearchOptions
): { ids: string[]; nextCursor: string | null } {
  const limit = Math.min(Math.max(options.limit ?? 24, 1), 100);
  const tokens = options.query ? splitTokens(options.query) : [];

  let intersectedIds: Set<string> | null = null;

  for (const token of tokens) {
    const tokenMatches = new Set<string>();
    const len = codePointLength(token);

    if (len >= 3) {
      const escapedFts = `"${token.replace(/"/g, '""')}"`;
      const ftsRows = sqlite
        .prepare(
          "SELECT recipe_id FROM recipes_fts WHERE recipes_fts MATCH ?"
        )
        .all(escapedFts) as Array<{ recipe_id: string }>;
      for (const row of ftsRows) {
        tokenMatches.add(row.recipe_id);
      }
    } else {
      const likeContains = `%${escapeLike(token)}%`;
      const likePrefix = `${escapeLike(token.toLowerCase())}%`;

      const shortRows = sqlite
        .prepare(
          `
          SELECT r.id AS recipe_id
          FROM recipes r
          WHERE r.name LIKE ? ESCAPE '\\' OR r.tags LIKE ? ESCAPE '\\'
          UNION
          SELECT ri.recipe_id AS recipe_id
          FROM recipe_ingredients ri
          INNER JOIN canonical_foods cf ON cf.id = ri.food_id
          WHERE cf.name LIKE ? ESCAPE '\\'
          UNION
          SELECT ri.recipe_id AS recipe_id
          FROM recipe_ingredients ri
          INNER JOIN food_aliases fa ON fa.food_id = ri.food_id
          WHERE fa.alias LIKE ? ESCAPE '\\'
          `
        )
        .all(likeContains, likeContains, likePrefix, likePrefix) as Array<{
        recipe_id: string;
      }>;
      for (const row of shortRows) {
        tokenMatches.add(row.recipe_id);
      }
    }

    if (intersectedIds === null) {
      intersectedIds = tokenMatches;
    } else {
      const nextSet = new Set<string>();
      for (const id of intersectedIds) {
        if (tokenMatches.has(id)) {
          nextSet.add(id);
        }
      }
      intersectedIds = nextSet;
    }

    if (intersectedIds.size === 0) {
      return { ids: [], nextCursor: null };
    }
  }

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (intersectedIds !== null) {
    const idList = Array.from(intersectedIds);
    const placeholders = idList.map(() => "?").join(", ");
    conditions.push(`r.id IN (${placeholders})`);
    params.push(...idList);
  }

  if (options.dishRole) {
    conditions.push("r.dish_role = ?");
    params.push(options.dishRole);
  }

  if (options.tag) {
    conditions.push("r.tags LIKE ? ESCAPE '\\'");
    params.push(`%"${escapeLike(options.tag)}"%`);
  }

  if (options.season) {
    conditions.push("(r.seasons = '[]' OR r.seasons LIKE ? ESCAPE '\\')");
    params.push(`%"${escapeLike(options.season)}"%`);
  }

  if (options.maxCookMinutes !== undefined) {
    conditions.push("(r.cook_minutes IS NULL OR r.cook_minutes <= ?)");
    params.push(options.maxCookMinutes);
  }

  if (options.favorite !== undefined) {
    conditions.push("r.favorite = ?");
    params.push(options.favorite ? 1 : 0);
  }

  if (options.mealEligible === true) {
    conditions.push("r.dish_role != 'condiment'");
    conditions.push("NOT (r.dish_role = 'drink' AND r.is_alcoholic = 1)");
  }

  if (options.ownerUserIds && options.ownerUserIds.length > 0) {
    const placeholders = options.ownerUserIds.map(() => "?").join(", ");
    conditions.push(`(r.owner_user_id IS NULL OR r.owner_user_id IN (${placeholders}))`);
    params.push(...options.ownerUserIds);
  }

  if (options.cursor) {
    const [cursorUpdatedAt, cursorId] = options.cursor.split("|");
    if (cursorUpdatedAt && cursorId) {
      conditions.push(
        "(r.updated_at < ? OR (r.updated_at = ? AND r.id < ?))"
      );
      params.push(cursorUpdatedAt, cursorUpdatedAt, cursorId);
    }
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const rows = sqlite
    .prepare(
      `
      SELECT r.id, r.updated_at
      FROM recipes r
      ${whereClause}
      ORDER BY r.updated_at DESC, r.id DESC
      LIMIT ?
      `
    )
    .all(...params, limit + 1) as SearchRecipeRow[];

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const lastRow = page[page.length - 1];
  const nextCursor =
    hasMore && lastRow ? `${lastRow.updated_at}|${lastRow.id}` : null;

  return {
    ids: page.map((r) => r.id),
    nextCursor
  };
}

export function rebuildRecipeFtsRow(
  sqlite: Database.Database,
  recipeId: string
): void {
  sqlite
    .prepare("DELETE FROM recipes_fts WHERE recipe_id = ?")
    .run(recipeId);

  const recipe = sqlite
    .prepare("SELECT id, name, tags, payload FROM recipes WHERE id = ?")
    .get(recipeId) as
    | { id: string; name: string; tags: string; payload: string }
    | undefined;

  if (!recipe) {
    return;
  }

  const ingRows = sqlite
    .prepare(
      `
      SELECT ri.raw_name, cf.name AS canonical_name
      FROM recipe_ingredients ri
      LEFT JOIN canonical_foods cf ON cf.id = ri.food_id
      WHERE ri.recipe_id = ?
      ORDER BY ri.sort ASC
      `
    )
    .all(recipeId) as Array<{ raw_name: string; canonical_name: string | null }>;

  const ingredientsText = ingRows
    .map((r) => (r.canonical_name ? `${r.raw_name} ${r.canonical_name}` : r.raw_name))
    .join(" ");

  let stepsText = "";
  try {
    const parsed = JSON.parse(recipe.payload) as {
      steps?: Array<{ instruction?: string }>;
    };
    if (Array.isArray(parsed.steps)) {
      stepsText = parsed.steps
        .map((s) => s.instruction ?? "")
        .join(" ");
    }
  } catch {
    stepsText = "";
  }

  let tagsText = "";
  try {
    const parsedTags = JSON.parse(recipe.tags) as unknown;
    if (Array.isArray(parsedTags)) {
      tagsText = parsedTags.filter((t): t is string => typeof t === "string").join(" ");
    }
  } catch {
    tagsText = "";
  }

  sqlite
    .prepare(
      `
      INSERT INTO recipes_fts (recipe_id, name, ingredients_text, steps_text, tags_text)
      VALUES (?, ?, ?, ?, ?)
      `
    )
    .run(recipe.id, recipe.name, ingredientsText, stepsText, tagsText);
}
