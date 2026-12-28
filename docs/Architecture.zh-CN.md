# Architecture — menutoday

English: [Architecture.md](Architecture.md)

全 TypeScript 技术栈，前后端解耦：Fastify 5 API 服务 + Next.js 前端，一个仓库，
一个 SQLite 文件。核心领域逻辑放在与框架无关的包里，前后端任意一侧可独立替换。

## 1. 技术栈

| 层 | 选型 | 理由 |
| --- | --- | --- |
| API 服务 | Fastify 5（`trustProxy: true`） | 快、schema 优先，官方插件覆盖 CORS、multipart、swagger；单 Node 进程独占数据 |
| 前端 | Next.js（App Router）+ TanStack Query | 客户端应用调用 API；SSR 仅用于需要 OG 标签的公开分享页（`/s/[token]`） |
| 样式 | Tailwind CSS v4 + DaisyUI 5 | 主题切换器与生成 CSS 的 `app/theme-plugin.mjs` 共用 `apps/web/src/themes.ts` 中的主题定义 |
| 语言 | TypeScript strict，全栈一致 | 从数据库行到 UI 的单一类型体系 |
| 数据库 | SQLite（`better-sqlite3`）+ Drizzle ORM | 家庭规模数据；WAL + 外键 + 短事务；`drizzle-kit` SQL 迁移 + FTS5 搜索 |
| 认证 | Better Auth（Drizzle 适配器，Fastify 挂载） | 邮箱密码 + httpOnly 会话；CLI 生成 Drizzle 表（`users`、`sessions`、`accounts`、`verifications`） |
| 校验 | Zod v4（`fastify-type-provider-zod`） | 同一套 schema 供路由、采集提取与表单共用；响应按 `z.output` 序列化 |
| 类型边界 | `@fastify/swagger` OpenAPI → `@hey-api/openapi-ts` | 自动生成 fetch SDK、`@tanstack/react-query` hooks/keys 与前端 `zod` 校验 schema |
| 出站 HTTP | `undici` 受控 `Agent` + `ipaddr.js` | 连接时刻 `connect.lookup` 拦截内网/保留 IP，并手动逐跳校验重定向 |
| 图片 | `sharp` | WebP 转换、缩略图、EXIF 纠偏、剥离元数据 |
| PWA | Web App Manifest | 可安装、屏幕常亮锁、剪贴板入口 |
| 定时任务 | `node-cron` + `job_runs` 台账表 | 按时区执行的每日 SQLite 在线热快照 |
| 界面文案 | `next-intl`（zh/en） | 客户端语言切换与 `apps/web/messages` 文案目录 |
| 测试 | Vitest + Playwright | 领域管道单测、`fastify.inject` 集成测试、端到端流程测试、漂移检查 |

决策记录：刻意选择前后端解耦，而非一体化全栈 UI 框架。代价：类型边界、Cookie、两个部署产物——
由 OpenAPI + TanStack Query 代码生成与同站点反向代理（§4、§10）弥合。收益：API 可直接服务
未来任何客户端（含原生移动端），两端互不携带对方的运行时约束。

## 2. 系统形态

```mermaid
flowchart LR
    B["浏览器 / PWA"] -->|"同源反向代理"| API["Fastify 5 API"]
    SSR["Next.js SSR (/s/[token])"] -->|"INTERNAL_API_URL"| API
    API --> AUTH["Better Auth"]
    API --> DOMAIN["packages/domain"]
    DOMAIN --> REC["推荐引擎"]
    DOMAIN --> NUT["营养引擎"]
    DOMAIN --> IMP["采集管道（AI）"]
    DOMAIN --> AST["助手编排器"]
    API --> IMG["packages/images (sharp)"]
    API --> DB[("SQLite WAL + FTS5 / Drizzle")]
    REC --> WX["Open-Meteo（受控抓取）"]
    IMP --> WEB["公开菜谱来源（受控抓取）"]
    NUT --> REF[("内置中食表 + USDA 参考库")]
```

```text
apps/api/            Fastify 5：路由注册、认证挂载、swagger、定时任务
apps/web/            Next.js：app router 页面、组件、manifest
packages/domain/     zod v4 schemas、推荐、生成、营养、采集、购物清单、助手编排
packages/db/         drizzle schema、SQL 迁移、FTS5 同步、备份/恢复
packages/images/     sharp 管道
packages/api-client/ 生成的 SDK + TanStack Query hooks + Zod schemas；前端唯一 API 访问层
sources/HowToCook/   git 子模块（Anduin2017/HowToCook），菜谱种子数据
data/                sqlite 文件、热快照、照片、生成的营养参考库（API 数据卷）
scripts/             build-nutrition-reference.ts、build-htc.ts、seed.ts、backup.ts、check-docs.ts
```

`packages/domain` 除参数注入的受控 `fetch` 接口（供天气、采集页面抓取与模型调用使用）外零 I/O 依赖。
前端从不手写 `fetch` 或 query keys：所有请求均经由 `packages/api-client`。

## 3. 数据模型

SQLite 开启 WAL 模式、`PRAGMA foreign_keys = ON`，启动时执行 `drizzle-kit` SQL 迁移。由于
SQLite 在事务内部会静默忽略 `PRAGMA foreign_keys = OFF`（导致 Drizzle 重建含子表引用的列/表时
`DROP TABLE` 失败），启动迁移器在 `migrate()` 事务外临时关闭 `foreign_keys`，在 `finally` 中恢复
为 `ON`，并断言 `PRAGMA foreign_key_check` 结果为空。

| 表 / 虚拟表 | 关键列 | 说明 |
| --- | --- | --- |
| `users`（及认证表） | Better Auth 管理（`users`、`sessions`、`accounts`、`verifications`） | 由 Better Auth CLI 为 Drizzle 生成 |
| `canonical_foods` | id, name UNIQUE, pagoda_group, nutrition_id, market_aisle | 忌口、储藏、购物合并与营养共享的标准食材中枢 |
| `food_aliases` | alias 主键, food_id 外键, source (`seed` \| `user`) | 中英同义词 + 用户确认的解析纠偏别名 |
| `recipes` | id, name, dish_role, prep_minutes, cook_minutes, servings, seasons, tags, payload JSON, source_url, source_raw JSON, created_by, updated_at | `payload` 存步骤与说明；`source_raw` 保留原始 JSON-LD/提取结构 |
| `recipe_ingredients` | id, recipe_id 外键, food_id 可空外键, raw_name, raw_amount_text, raw_unit, grams 可空, group_label, optional | `grams` 无法换算时完整保留原始用量文本 |
| `recipes_fts` | 虚拟表 `fts5(name, ingredients_text, steps_text, tags_text, tokenize='trigram')` | 触发器同步；处理 `>=3` 字符子串检索 |
| `recipe_photos` | id, recipe_id 外键, webp_path, thumb_path, sort | 文件存于 `data/photos/`，绝不存 DB blob |
| `menus` | id, family_id 外键, date, status (`draft` \| `pinned`), current_version, servings_scale, updated_at | unique(`family_id`, `date`)；支持待客份量缩放 |
| `meal_plans` | id, menu_id 外键, slot, recipe_id 外键, sort, servings_override 可空 | unique(`menu_id`, `slot`, `recipe_id`) |
| `menu_versions` | id, menu_id 外键, version, snapshot JSON, created_at | unique(`menu_id`, `version`)；快照创建后即不可变 |
| `shopping_checks` | date, food_key, checked, client_ts, updated_by | 主键(`date`, `food_key`)；按单调 `client_ts` 合并勾选 |
| `meal_logs` | id, member_id, name, recipe_id 可空外键, date, meal, servings_eaten, rating, note, nutrition_snapshot JSON | 菜谱删除 → `SET NULL`；快照保留 |
| `log_batches` | request_id 主键, fingerprint, created_at | 用餐记录与草稿确认的幂等去重 |
| `drafts` | id, name, narration, source_url, payload JSON, created_by, created_at | “还想做的菜”与待确认录入草稿 |
| `memories` | id, content, evidence_quote, active, created_by, created_at | 用户可查看、启停与删除的助手记忆 |
| `pantry` | id, food_id 可空外键, name, grams 可空, updated_at | 推荐筛选与买菜预勾输入 |
| `settings` | 单行 JSON + `updated_at`：exclusions、allergens、max_cook_minutes、avoid_days、kcal_target、adult_equivalent_factor、timezone、location、memory_enabled | 基于 `updated_at` 乐观并发校验 |
| `shares` | token 主键, menu_version_id 外键, expires_at, created_by | 只读公开分享链接 |
| `nutritions` | id, name UNIQUE, kcal, protein, carbs, fat, sodium_mg, edible_ratio, rehydration_factor, per_piece_g, source_code, source_url | 脚本由中食表 + USDA Foundation Foods 构建 |
| `job_runs` | job_name, run_key 主键, ran_at, status | 定时任务幂等执行台账 |

中英文混合全文搜索（`packages/db/search`）：SQLite FTS5 默认 `unicode61` 无法对中文分词，而内置
`trigram` 对少于 3 个字符的词返回空集。查询层将 `>=3` 字符片段路由至加引号的 FTS5 `trigram`
`MATCH` 表达式，将 1–2 字中文词（如 `牛肉`、`豆腐`）路由至带索引的 `canonical_foods` /
`food_aliases` 前缀匹配加 `recipes.name` / `tags` 参数化 `LIKE` 查询（家庭规模数据下耗时 `<2 ms`）。

## 4. API 设计

JSON API 挂载在 Fastify 5 的 `/api/*` 下。`packages/domain/schemas` 中的 Zod v4 schema 是唯一
事实来源：`fastify-type-provider-zod` 校验入参并序列化响应，`@fastify/swagger` 输出
`/api/openapi.json`，`@hey-api/openapi-ts` 生成 `packages/api-client`（SDK + `@tanstack/react-query`
配置 + 客户端 Zod schema）。OpenAPI 规范变更后须重新生成客户端，生成产物不得与规范漂移。

```text
GET/POST/PUT/DELETE  /api/recipes[/:id]           + PATCH /favorite（PUT 校验 updated_at → 409）
POST                 /api/capture/search|extract|save
POST                 /api/capture/extract/:id/clarify
GET/POST/PUT/DELETE  /api/capture/drafts[/:id]
GET/POST/DELETE      /api/foods/aliases           用户习得的食材与单位别名
GET                  /api/menu/:date              当日菜单与版本元数据
POST                 /api/menu/:date/generate     mode=smart|random|balanced
PUT                  /api/menu/:date              创建菜单 / 缩放份量 / 编辑槽位
DELETE               /api/menu/:date              查询参数 updated_at
POST                 /api/menu/:date/pin|swap
GET/PUT              /api/menu/:date/share        创建/轮换/撤销分享链接
GET                  /api/shopping/:date          按分区合并购物清单 + 储藏预勾
PUT                  /api/shopping/:date/checks   按 (food_key, client_ts) 幂等同步勾选
GET                  /api/logs[/:id]              + POST（request_id 幂等）/ PUT / DELETE
GET                  /api/review?days=14
GET/PUT              /api/settings                校验 updated_at → 409
GET/POST/PATCH/DEL   /api/memories[/:id]          查看、确认、启停、删除记忆
GET                  /api/nutrition/estimate?recipe_id=
POST                 /api/assistant/chat          提议以校验后的草稿返回
GET                  /api/assistant/status        当前模式，不含凭证
POST                 /api/backup/export           流式导出可移植归档
ALL                  /api/auth/*                  Better Auth 处理器（隔离默认 JSON 解析器）
GET                  /api/health
```

认证与代理衔接：`/api/auth/*` 在独立封装的 Fastify 插件作用域内通过 `fromNodeHeaders` 与原始请求流
桥接，避免 Fastify 默认 JSON 解析器提前消费请求体导致 Better Auth 挂起。开发环境仅对 `localhost`
开启带凭证 CORS；生产环境由反向代理将 `/` → Next 与 `/api` → Fastify（`trustProxy: true`）
映射至同一站点，Cookie 保持第一方且关闭 CORS；Next 服务端渲染 `/s/[token]` 时通过内部地址
`INTERNAL_API_URL`（`http://127.0.0.1:3001`）直连 Fastify，避免经公网 TLS 回环。

错误统一为 `{ code, message, field? }`；可变实体并发冲突返回 `409` 及最新服务端快照；采集管道要么
返回通过校验的预览，要么返回具名失败原因。

菜单 PUT 和生成请求仅在创建菜单时省略 `updated_at`。编辑、重新生成、固定、换菜和删除均须传入当前
`updated_at`。版本不匹配时返回 `409 VERSION_CONFLICT`，`current` 为最新菜单或 `null`。
生成与 AI 换菜在调用模型前和写入事务中各校验一次版本。

回顾的 `end_date` 和助手的 `context_date` 默认取家庭 IANA `timezone` 下的当天日期。

## 5. 推荐管道

`packages/domain/recommendation/` —— 基于仓储接口的纯函数，无需服务器即可完整单元测试。

```text
candidates = 可入餐菜谱（排除 condiment 调味料与含酒精 drink 角色）
  → 硬过滤：忌口（含过敏原组，经 canonical_foods + food_aliases 解析）
            cook_minutes ≤ max_cook_minutes
            近期去重（avoid_days，做菜历史 ∪ meal_logs）
            指定清库存/储藏食材时要求命中至少一项标准食材
  → 搭配：AI 搭配器（packages/domain/generation）按三个提示词通道组织——
          系统提示词承载规则与家庭偏好（mode 语义、kcal 目标、
          膳食宝塔目标 × adult_equivalent_factor）；
          带标签的食谱资源段承载完整的过滤后候选池（不设上限），
          每个候选精简为：id、名称、简短描述、dish_role、cook_minutes、
          每份 kcal/钠、收藏、评分、储藏命中率；
          上下文段承载日期、季节、天气、储藏与清库存食材名、
          生效 memories、近期做菜摘要
  → 校验：逐个 recipe_id 对回候选池；未知 id 丢弃、重复 id 去重，
          请求餐次为空则以 502 LLM_UNAVAILABLE 失败
  → 均衡：自底向上汇总标准食材克数与 sodium_mg，
          对比「膳食宝塔 2022」目标 × adult_equivalent_factor 打分
  → 输出：每道菜附带 ai reason，并给出全天 rationale
```

不变量：先过滤后搭配，过滤规则不交给模型放宽；搭配器只能从过滤后的候选池中选菜；均衡打分
由服务端基于标准食材确定性计算；每条结果均携带 `reasons[]`。若过滤后候选池为空，生成接口返回
`422 VALIDATION_ERROR`，附 `field: "constraints"` 和 `unsatisfied_constraints`，不调用模型，也不写入菜单。

搭配器位于 `packages/domain/generation/`——针对过滤后候选池的纯提示词构建与校验函数，
可用桩 LLM 调用器测试。降级为纯 AI：未配置凭据返回 `503 LLM_NOT_CONFIGURED`，传输或
schema 校验失败返回 `502 LLM_UNAVAILABLE`；不存在基于规则的兜底路径。

## 6. 营养流水线

`packages/domain/nutrition/` —— 确定性估算。
配料 → 可食生重克数（声明克数 > 密度/按个份量换算 × `edible_ratio` ÷ 水发态输入的
`rehydration_factor` > 缺失）→ 每 100g 参考查询（`kcal`、`protein`、`carbs`、`fat`、`sodium_mg`；
包装标签仅允许覆盖 `kcal`）→ 全菜谱累加（含生抽、豆瓣酱、食用油与盐）→ 按 `servings` 均分 →
记录时刻冻结快照 × `servings_eaten`。

回顾仅根据用餐快照统计 `dish_role` 次数并汇总 `pagoda_grams`。修改食用份量时按比例缩放营养值和克数，
不改变菜品角色。旧记录或仅有菜名的记录缺少相应数据时，分别计入 `missing_dish_role_logs_count` 和
`missing_pagoda_logs_count`。没有任何食物组克数时，`pagoda_coverage` 为 `[]`。

`scripts/build-nutrition-reference.ts` 从锁定的数字化《中国食物成分表（标准版第 6 版）》条目（中式食材
与调味品优先）加 *USDA FoodData Central Foundation Foods* 生成参考库，每行保留 `source_code` 与
`source_url`。仅当全部非可选配料均解析成功时 `complete` 为 `true`。

## 7. 采集管道

`packages/domain/capture/` —— AI 原生提取。确定性解析级联（JSON-LD → microdata → 站点适配器 →
文本启发式）已移除：模型是解析器，服务端是校验者，用户是确认者。

1. 输入归一化：JSON 输入被判别为 链接 / 文本 / 照片。照片先经 `POST /api/photos` 上传并以
   `PhotoDescriptor[]` 传入；管道按描述符（路径校验后）读取内容哈希 WebP 文件作为视觉输入；链接经共享 `undici.Agent` 受控抓取——预检协议（`https:`）与字面量 IP，
   建连时由自定义 `connect.lookup`（`all: true` + `ipaddr.js`）拦截所有内网、回环、链路本地与
   云元数据 IPv4/IPv6 地址，限制响应体 2 MB 与超时 10 秒，`redirect: "manual"` 手动校验至多
   `3` 跳重定向的每一跳目标；仅允许白名单短链域名跨站跳转（如 `xhslink.com` →
   `xiaohongshu.com`），抓取请求保留 `xsec_token`、`xsec_source` 等平台安全参数，落库展示的
   `source_url` 剥离追踪噪声。不带 Cookie、不登录、不绕过验证码。
2. 模型提取：单次具备视觉能力的 OpenAI 兼容 `POST /chat/completions` 结构化 JSON 输出，普通
   `fetch` 40 秒总超时（端点由管理员配置，SSRF 页面抓取防护不适用）；网关拒绝 `response_format`
   时去掉该参数重试一次；模型输出解析容忍 fenced JSON 与 content-parts 数组。模型接收页面文本、
   转写文本和/或图片，返回名称、
   `dish_role`、带用量的配料、步骤、时长、份量、标签、可选的逐字段补全，以及至多 3 个澄清问题。
3. 服务端校验：模型输出经 Zod 校验；不合法的输出直接拒绝、绝不修补——调用以
   `502 LLM_UNAVAILABLE` 失败。配料标准化在服务端对 `canonical_foods` / `food_aliases`
   确定性完成；未命中行携带 `candidate_foods[]`。模型凭自身知识补全的字段记入
   `ai_completed_fields`；抓取到的 JSON-LD 与原始页面负载持久化为 `source_raw`。
4. 澄清：返回问题时，预览存入内存中的提取会话（`1 小时` TTL，绝不持久化或备份）；回答仅在
   存储的输入上下文上重跑模型精炼步骤。会话丢失即需重新投放输入。
5. 按名搜索：先经 FTS5 搜索本地菜谱库；随后由模型经网关内置的通用 `web_search` 工具执行真正的
   网络搜索找到真实菜谱页面，受控抓取至多 3 个，由 AI 综合抓取到的页面文本总结出一份或多份
   结构化菜谱——来源中明显不同的版本分别成篇。`source_raw` 保留每个抓取页面的负载，每份菜谱的
   `ai_completed_fields` 仅标注未经来源支撑的补全。当无任何页面可抓取时，改为由模型依据记忆
   生成明确标注的 AI 知识回退草稿。结果在确认前只是预览。
6. 降级：未配置 LLM 时，提取 / 澄清 / 搜索返回 `503 LLM_NOT_CONFIGURED`；模型调用失败
   返回 `502 LLM_UNAVAILABLE`。`POST /api/capture/save` 与全部草稿路由保持确定性 CRUD。

种子导入：`scripts/build-htc.ts` 遍历 `sources/HowToCook/dishes/*` 全部十个子目录（按提交锁定，
The Unlicense），经确定性目录映射表赋予 `dish_role`，将公式/区间用量提取为 `raw_amount_text` + 标称
`grams`，小节标题提取为 `group_label`，泡发与动火时长拆分为 `prep_minutes` / `cook_minutes`，图片经
`packages/images` 处理。按子模块源路径幂等原地更新。种子导入保持确定性与离线，不使用模型。

## 8. 图片管道

图片经 `POST /api/photos` 上传，API 侧由 `@fastify/multipart` 限制文件数与体积。
`packages/images`（`sharp`）执行 EXIF 纠偏、转码 WebP、生成展示图（`≤1600px`）与缩略图（`≤480px`）、
剥离元数据，按内容哈希写入 `data/photos/{yyyy}/{hash}.webp`，路径记入 `recipe_photos`。

## 9. PWA 与分享

- 采集入口与安装：Next 提供 manifest（`standalone`、主题色）。`/capture` 在页面聚焦时提供
  一键剪贴板粘贴横幅，作为剪贴板采集路径。
- 烹饪模式常亮：在用户点击进入烹饪模式的交互回调内调用 `navigator.wakeLock.request("screen")`
  （兼容 iOS 18.4+ 主屏幕 Web App），并在 `visibilitychange` 回到前台时自动重连。
- 并发边界：整单编辑（`recipes`、`menus`、`settings`）要求在线并校验 `updated_at`，
  杜绝家庭成员间静默覆盖。
- 对外分享：可用时走 `navigator.share({ title, url })`，否则生成可选过期时间的 `/s/[token]` 链接，
  由 Next 经 `INTERNAL_API_URL` 服务端渲染聊天 OG 预览卡。固定或分享时为当前版本创建一次快照，
  草稿也可分享。编辑、重新生成或换菜都会递增 `current_version`，仅已固定的菜单自动为每个新版本
  创建快照。已有链接仍指向原快照。

## 10. 部署与运维

- 单一反向代理终结 TLS 并映射同一站点：`/` → Next（`next start`），`/api` → Fastify
  （`trustProxy: true`）。`data/` 挂载持久化卷，健康检查位于 `/api/health`。
- 认证引导完成前仅绑定回环地址。
- 定时备份：`node-cron` 按首个家庭的 IANA `timezone` 在每日 03:30 触发。
  `job_runs` 按同一时区的日期跳过已成功的任务。
- 备份与恢复：
  1. 每日在线 SQLite 热快照：通过 `better-sqlite3` 的 `.backup()` 写入数据库同级的 `backups/` 目录，
     在 WAL 读写并发下保持快照一致。
  2. 可移植版本归档（`scripts/backup.ts` 与 `/api/backup/export`）：将带 schema 版本号的 JSON 与
     `data/photos/` 打包为 `.tar.zst`/`.zip`（HTTP 导出）或 `.tar.gz`（CLI 默认，按输出文件扩展名推断格式），
     CLI 导出拒绝覆盖已有文件。
  3. 仅支持离线恢复，无 HTTP 恢复接口。先停止 API 和所有数据库写入进程，等待备份结束，再在仓库根目录运行
     `npm run backup -- restore <archive> --service-stopped`。`DATABASE_PATH` 和 `PHOTOS_DIR` 须与服务一致，
     默认分别为 `data/menu_today.db` 和 `data/photos`。CLI 暂存不超过 500 MiB 的归档，校验迁移哈希、
     表数据、照片哈希和 SQLite 完整性后才替换数据库和照片。
     原文件保存在数据库同级的 `backups/pre-restore-*` 目录，替换失败时尝试回滚。
     若 `<DATABASE_PATH>.restore-pending` 仍存在，保持停写，按该文件中的路径恢复数据库和照片后再删除标记并重启。
- 密钥（`AUTH_SECRET`、可选 `FDC_API_KEY`、可选 LLM 配置）仅存于环境变量，绝不写入日志、状态接口或备份。

## 11. 测试

- 单元：推荐硬过滤、AI 搭配校验（桩 LLM 调用器）、自底向上宝塔克数与 `sodium_mg` 均衡打分、营养单位/可食部/泡发换算、
  `HowToCook` 公式与子分组解析、以假模型驱动的采集提取编排（schema 拒绝、`ai_completed_fields`
  标注、澄清会话生命周期与 TTL）、确定性配料标准化、中英混合搜索（`1–2` 字词对比
  `>=3` 字词）、`request_id` 与 `client_ts` 幂等合并。
- 迁移与备份：在含外键子表数据的非空 SQLite 上重放 Drizzle 表重建迁移并断言 `foreign_key_check`，
  以及归档备份/恢复往返测试。
- 安全与集成：`fastify.inject` 路由套件覆盖 `409` 并发冲突、会话边界，以及 `undici` SSRF 防护对回环地址、
  内网网段、IPv6 映射地址与短链跨站重定向跳数的拦截测试。
- 漂移检查：`packages/api-client` 相对 `/api/openapi.json` 漂移即失败（`npm run codegen:api`）；
  `Design.zh-CN.md` /
  `Architecture.zh-CN.md` 章节结构相对基准英文文档漂移即失败（`scripts/check-docs.ts`）。
- E2E（Playwright）：以桩模型驱动的 AI 采集（粘贴 + 照片投放 → 澄清 → 带标注预览 → 保存）→
  菜单生成/缩放 → 固定 → 分享 → 未登录打开 `/s/[token]` 校验 OG 与只读隔离；买菜勾选同步；
  记账 → 14 天回顾汇总。

## 12. 安全

- Better Auth 会话采用 httpOnly、`SameSite=Lax`、`Secure` Cookie，生产环境同源部署，显式校验
  `trustedOrigins`，开发环境 CORS 仅限 `localhost`。
- 所有 HTTP、采集、备份与模型输出边界均经严格 Zod v4 schema 校验。
- 公开 `/s/[token]` 路由只读、高熵 token 门控、可设过期时间，且严格限制在冻结的 `menu_versions` 快照。
- SSRF 与不可信 HTML 防护：`undici` `connect.lookup` 在建连时刻锁定并拦截所有内网/回环/链路本地/元数据
  IP（覆盖首跳与手动重定向各跳）；抓取内容按不可信数据解析净化，绝不作为原始 HTML 渲染。
- `data/photos/` 下文件名全为内容哈希，文件路径零用户输入；归档解压在暂存目录校验路径穿越（zip-slip）
  与解压炸弹上限。
- 助手调用不带凭证、不重放聊天历史；模型密钥严格保留在服务端环境变量。

## 13. 助手集成

`packages/domain/assistant/` —— 纯工具编排器，无需真实模型即可完整测试。

- 流程：消息 → 上下文构建（当 `memory_enabled` 开启时读取激活 `memories`、近期做菜摘要、储藏、南北半球季节、
  天气）→ 推荐硬过滤 → 至多 20 个合格候选菜谱（含营养与钠）→ 模型调用 → 服务端校验 → 待确认草稿。
- 模型契约：OpenAI 兼容 `POST /chat/completions` 结构化 JSON 响应，普通 `fetch` 40 秒总超时；
  仅发送当前消息与有界上下文，绝不发送历史对话记录。解析容忍 fenced JSON 与 content-parts
  数组；网关拒绝 `response_format` 时去掉该参数重试一次。
- 校验：提议菜谱 ID 必须属于过滤后候选集；`memories` 提议的 `evidence_quote` 必须逐字出现在当前消息中；
  未知菜名与无效餐次直接丢弃。持久化写入仅在用户显式确认后经标准 Zod 路由发生（`request_id` 幂等）。
- 降级：饭搭子为纯 AI 流程。未配置 `ASSISTANT_*` 时聊天接口返回 `503 LLM_NOT_CONFIGURED`；模型调用
  失败返回 `502 LLM_UNAVAILABLE`。`/api/assistant/status` 仅暴露 `llm_configured` 与 `memory_enabled`。
- 上线节奏：P1 记忆抽取；P2 对话式排餐与换菜；P3 自然语言记账解析与回顾解说。
