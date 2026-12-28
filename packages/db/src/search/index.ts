import type Database from "better-sqlite3";
import { match as pinyinMatch, pinyin } from "pinyin-pro";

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

interface CandidateRecipeRow {
  id: string;
  name: string;
  tags: string;
  updated_at: string;
}

interface CandidateIngredientRow {
  recipe_id: string;
  raw_name: string;
  canonical_name: string | null;
  alias: string | null;
}

interface RecipeSearchCandidate {
  id: string;
  name: string;
  tags: string[];
  ingredients: string[];
  updatedAt: string;
}

interface ScoredRecipe {
  id: string;
  score: number;
  updatedAt: string;
}

const PINYIN_CACHE_LIMIT = 5000;
const compactPinyinCache = new Map<string, string>();
const ASCII_TOKEN_RE = /^[a-z0-9]+$/;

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

function getCompactPinyin(text: string): string {
  const cached = compactPinyinCache.get(text);
  if (cached !== undefined) {
    return cached;
  }
  const compact = pinyin(text, { toneType: "none", type: "array", v: true })
    .join("")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  if (compactPinyinCache.size >= PINYIN_CACHE_LIMIT) {
    compactPinyinCache.clear();
  }
  compactPinyinCache.set(text, compact);
  return compact;
}

function boundedLevenshtein(a: string, b: string, maxDist: number): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) {
    return maxDist + 1;
  }
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) {
    prev[j] = j;
  }
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ai === b.charCodeAt(j - 1) ? 0 : 1;
      const val = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
      curr[j] = val;
      if (val < rowMin) {
        rowMin = val;
      }
    }
    if (rowMin > maxDist) {
      return maxDist + 1;
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n]!;
}

function hasFuzzyTypoMatch(text: string, tokenLower: string): boolean {
  if (tokenLower.length < 4 || !ASCII_TOKEN_RE.test(tokenLower)) {
    return false;
  }
  const maxDist = tokenLower.length >= 8 ? 2 : 1;
  const targets = [getCompactPinyin(text)];
  const asciiWords = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
  for (const word of asciiWords) {
    targets.push(word);
  }
  const minWin = Math.max(1, tokenLower.length - maxDist);
  const maxWin = tokenLower.length + maxDist;
  for (const target of targets) {
    if (target.length < minWin) {
      continue;
    }
    if (target.length <= maxWin) {
      if (boundedLevenshtein(tokenLower, target, maxDist) <= maxDist) {
        return true;
      }
      continue;
    }
    for (let win = minWin; win <= maxWin; win++) {
      for (let start = 0; start <= target.length - win; start++) {
        if (boundedLevenshtein(tokenLower, target.slice(start, start + win), maxDist) <= maxDist) {
          return true;
        }
      }
    }
  }
  return false;
}

function scoreTextMatch(
  text: string,
  token: string,
  tokenLower: string,
  weights: {
    exact: number;
    prefix: number;
    substring: number;
    continuousPinyin: number;
    fuzzyPinyin: number;
    typo: number;
  }
): number {
  if (!text) {
    return 0;
  }
  const lower = text.toLowerCase();
  if (lower === tokenLower) {
    return weights.exact;
  }
  if (lower.startsWith(tokenLower)) {
    return weights.prefix;
  }
  if (lower.includes(tokenLower)) {
    return weights.substring;
  }
  if (pinyinMatch(text, token, { continuous: true, v: true }) !== null) {
    return weights.continuousPinyin;
  }
  if (pinyinMatch(text, token, { v: true }) !== null) {
    return weights.fuzzyPinyin;
  }
  if (hasFuzzyTypoMatch(text, tokenLower)) {
    return weights.typo;
  }
  return 0;
}

function parseTagsJson(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter((t): t is string => typeof t === "string" && t.length > 0);
    }
  } catch {
    return [];
  }
  return [];
}

function buildFilterConditions(options: HybridSearchOptions): {
  conditions: string[];
  params: unknown[];
} {
  const conditions: string[] = [];
  const params: unknown[] = [];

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

  return { conditions, params };
}

export function searchRecipeIds(
  sqlite: Database.Database,
  options: HybridSearchOptions
): { ids: string[]; nextCursor: string | null } {
  const limit = Math.min(Math.max(options.limit ?? 24, 1), 100);
  const tokens = options.query ? splitTokens(options.query) : [];
  const { conditions, params } = buildFilterConditions(options);

  if (tokens.length === 0) {
    if (options.cursor) {
      const [cursorUpdatedAt, cursorId] = options.cursor.split("|");
      if (cursorUpdatedAt && cursorId) {
        conditions.push("(r.updated_at < ? OR (r.updated_at = ? AND r.id < ?))");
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

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const recipeRows = sqlite
    .prepare(
      `
      SELECT r.id, r.name, r.tags, r.updated_at
      FROM recipes r
      ${whereClause}
      `
    )
    .all(...params) as CandidateRecipeRow[];

  if (recipeRows.length === 0) {
    return { ids: [], nextCursor: null };
  }

  const candidateMap = new Map<string, RecipeSearchCandidate>();
  const ingredientSeen = new Map<string, Set<string>>();

  for (const row of recipeRows) {
    candidateMap.set(row.id, {
      id: row.id,
      name: row.name,
      tags: parseTagsJson(row.tags),
      ingredients: [],
      updatedAt: row.updated_at
    });
    ingredientSeen.set(row.id, new Set<string>());
  }

  const ingRows = sqlite
    .prepare(
      `
      SELECT ri.recipe_id, ri.raw_name, cf.name AS canonical_name, fa.alias
      FROM recipe_ingredients ri
      INNER JOIN recipes r ON r.id = ri.recipe_id
      LEFT JOIN canonical_foods cf ON cf.id = ri.food_id
      LEFT JOIN food_aliases fa ON fa.food_id = ri.food_id
      ${whereClause}
      `
    )
    .all(...params) as CandidateIngredientRow[];

  for (const row of ingRows) {
    const candidate = candidateMap.get(row.recipe_id);
    const seen = ingredientSeen.get(row.recipe_id);
    if (!candidate || !seen) {
      continue;
    }
    for (const term of [row.raw_name, row.canonical_name, row.alias]) {
      if (term && !seen.has(term)) {
        seen.add(term);
        candidate.ingredients.push(term);
      }
    }
  }

  const ftsMatchesPerToken = tokens.map((token) => {
    const matched = new Set<string>();
    if (codePointLength(token) >= 3) {
      const escapedFts = `"${token.replace(/"/g, '""')}"`;
      const ftsRows = sqlite
        .prepare("SELECT recipe_id FROM recipes_fts WHERE recipes_fts MATCH ?")
        .all(escapedFts) as Array<{ recipe_id: string }>;
      for (const row of ftsRows) {
        matched.add(row.recipe_id);
      }
    }
    return matched;
  });

  const scored: ScoredRecipe[] = [];

  for (const candidate of candidateMap.values()) {
    let totalScore = 0;
    let allTokensMatched = true;

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      const tokenLower = token.toLowerCase();

      let bestTokenScore = scoreTextMatch(candidate.name, token, tokenLower, {
        exact: 1000,
        prefix: 850,
        substring: 700,
        continuousPinyin: 600,
        fuzzyPinyin: 450,
        typo: 250
      });

      for (const tag of candidate.tags) {
        const s = scoreTextMatch(tag, token, tokenLower, {
          exact: 550,
          prefix: 520,
          substring: 500,
          continuousPinyin: 400,
          fuzzyPinyin: 300,
          typo: 150
        });
        if (s > bestTokenScore) {
          bestTokenScore = s;
        }
      }

      for (const ing of candidate.ingredients) {
        const s = scoreTextMatch(ing, token, tokenLower, {
          exact: 480,
          prefix: 460,
          substring: 450,
          continuousPinyin: 350,
          fuzzyPinyin: 250,
          typo: 120
        });
        if (s > bestTokenScore) {
          bestTokenScore = s;
        }
      }

      if (bestTokenScore === 0 && ftsMatchesPerToken[i]!.has(candidate.id)) {
        bestTokenScore = 100;
      }

      if (bestTokenScore === 0) {
        allTokensMatched = false;
        break;
      }

      totalScore += bestTokenScore;
    }

    if (allTokensMatched) {
      scored.push({
        id: candidate.id,
        score: totalScore,
        updatedAt: candidate.updatedAt
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (b.updatedAt !== a.updatedAt) {
      return b.updatedAt > a.updatedAt ? 1 : -1;
    }
    return b.id > a.id ? 1 : b.id < a.id ? -1 : 0;
  });

  let filtered = scored;
  if (options.cursor) {
    const [scoreStr, cursorUpdatedAt, cursorId] = options.cursor.split("|");
    const cursorScore = Number(scoreStr);
    if (Number.isFinite(cursorScore) && cursorUpdatedAt && cursorId) {
      filtered = scored.filter((item) => {
        if (item.score !== cursorScore) {
          return item.score < cursorScore;
        }
        if (item.updatedAt !== cursorUpdatedAt) {
          return item.updatedAt < cursorUpdatedAt;
        }
        return item.id < cursorId;
      });
    }
  }

  const hasMore = filtered.length > limit;
  const page = hasMore ? filtered.slice(0, limit) : filtered;
  const lastRow = page[page.length - 1];
  const nextCursor =
    hasMore && lastRow ? `${lastRow.score}|${lastRow.updatedAt}|${lastRow.id}` : null;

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
