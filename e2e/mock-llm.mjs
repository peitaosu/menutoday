import http from "node:http";

const EXTRACTION_CONTENT = (stepInstruction) => ({
  name: "番茄炒蛋",
  description: "家常快手菜",
  dish_role: "mixed",
  prep_minutes: 5,
  cook_minutes: 10,
  servings: 2,
  tags: ["家常"],
  steps: [{ instruction: stepInstruction }],
  ingredients: [
    { raw_name: "西红柿", raw_amount_text: "200g", raw_unit: "g", grams: 200 },
    { raw_name: "鸡蛋", raw_amount_text: "3个", raw_unit: "个", grams: null }
  ],
  ai_completed_fields: [],
  questions: []
});

const SEARCH_CONTENT = {
  candidates: [
    {
      title: "番茄炒蛋",
      url: "https://127.0.0.1/blocked-1",
      source_name: "example"
    },
    {
      title: "番茄炒蛋的做法",
      url: "https://127.0.0.1/blocked-2",
      source_name: "example2"
    }
  ]
};

const SUMMARIZE_CONTENT = {
  name: "番茄炒蛋",
  description: "家常快手菜",
  dish_role: "mixed",
  prep_minutes: 5,
  cook_minutes: 10,
  servings: 2,
  tags: ["家常"],
  steps: [{ instruction: "打散鸡蛋热油炒熟，下西红柿翻炒出汁回锅鸡蛋" }],
  ingredients: [
    { raw_name: "西红柿", raw_amount_text: "200g", raw_unit: "g", grams: 200 },
    { raw_name: "鸡蛋", raw_amount_text: "3个", raw_unit: "个", grams: null }
  ],
  ai_completed_fields: [],
  questions: []
};

const KNOWLEDGE_CONTENT = {
  name: "番茄炒蛋",
  description: "AI 知识版本",
  dish_role: "mixed",
  prep_minutes: null,
  cook_minutes: 10,
  servings: 2,
  tags: [],
  steps: [{ instruction: "打散鸡蛋热油炒熟后与西红柿同炒" }],
  ingredients: [
    { raw_name: "西红柿", raw_amount_text: "200g", raw_unit: "g", grams: 200 }
  ],
  ai_completed_fields: ["steps", "ingredients", "cook_minutes"],
  questions: []
};

function readMessages(rawBody) {
  try {
    const parsed = JSON.parse(rawBody);
    const system = parsed.messages?.find((m) => m.role === "system")?.content ?? "";
    const user = parsed.messages?.find((m) => m.role === "user")?.content ?? "";
    return { system, user };
  } catch {
    return { system: "", user: "" };
  }
}

function parseUserSection(user, label) {
  const match = user.match(new RegExp(`\\[${label}\\]\\n([\\s\\S]*?)\\n\\n\\[`));
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", () => {
    const { system, user } = readMessages(body);
    let content;

    if (system.includes("每日菜单搭配器")) {
      const resource = parseUserSection(user, "食谱资源") ?? [];
      const slotMatch = user.match(/请为以下餐次搭配菜品并返回 JSON：(.+)/);
      const slots = (slotMatch?.[1] ?? "晚餐").split("、");
      content = {
        rationale: "按均衡原则从库中选取",
        slots: Object.fromEntries(
          slots.map((slot, idx) => [
            slot,
            resource[idx] ? [{ recipe_id: resource[idx].id, reason: "均衡搭配候选" }] : []
          ])
        )
      };
    } else if (system.includes("挑选一道替换菜品")) {
      const resource = parseUserSection(user, "食谱资源") ?? [];
      content = resource[0]
        ? { recipe_id: resource[0].id, reason: "轮换到这道更均衡" }
        : {};
    } else if (system.includes("饭搭子")) {
      const contextMatch = user.match(/^Context:\n([\s\S]*?)\n\nMessage:\n([\s\S]*)$/);
      let candidates = [];
      let contextDate = "";
      let message = contextMatch?.[2] ?? "";
      if (contextMatch) {
        try {
          const parsedContext = JSON.parse(contextMatch[1]);
          candidates = parsedContext.eligible_candidates ?? [];
          contextDate = parsedContext.date ?? "";
        } catch {
          candidates = [];
        }
      }
      if (message.includes("不吃香菜")) {
        content = {
          reply: "好的，已记下家里的忌口偏好。",
          proposals: {
            memory_drafts: [{ content: "家里不吃香菜", evidence_quote: "不吃香菜" }]
          }
        };
      } else if (candidates.length > 0 && contextDate) {
        content = {
          reply: "今晚可以试试这道清淡的。",
          proposals: {
            menu_draft: {
              date: contextDate,
              slots: { breakfast: [], lunch: [], dinner: [candidates[0].id] },
              rationale: "从家里现有食材中选的清淡搭配"
            }
          }
        };
      } else {
        content = { reply: "已整理建议，请在下方确认。", proposals: { memory_drafts: [] } };
      }
    } else if (body.includes("authentic Chinese recipe pages")) {
      content = SEARCH_CONTENT;
    } else if (body.includes("You summarize recipes for")) {
      content = { recipes: [SUMMARIZE_CONTENT] };
    } else if (body.includes("purely from your own cooking knowledge")) {
      content = KNOWLEDGE_CONTENT;
    } else if (body.includes("当前提取结果")) {
      content = EXTRACTION_CONTENT("按用户澄清的做法完成番茄炒蛋");
    } else {
      content = EXTRACTION_CONTENT("打散鸡蛋热油炒熟，下西红柿翻炒出汁回锅鸡蛋");
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(content) } }]
      })
    );
  });
});

const port = Number(process.env.MOCK_LLM_PORT ?? 3999);
server.listen(port, "127.0.0.1", () => {
  console.log(`mock LLM listening on http://127.0.0.1:${port}`);
});
