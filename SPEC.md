# App Radar — 项目说明

> 给 Claude Code 的工作方式：
> 1. 先读完本文档和 `docs/market-method.md` 再动手。
> 2. 接口和参数先实测，结果和文档不一致时以实测为准，并告诉我差异。
> 3. 所有密钥只从环境变量读取，绝不写进代码或提交到仓库。仓库是公开的：收件邮箱、我自己的标注和备注也不进仓库。
> 4. 决策边界见第 8 节。每个决定在 `DECISIONS.md` 里记一行（选了什么、为什么）。

## 1. 目标

个人自用。每天从 Apple App Store 的免费公开接口抓取美国、日本、中国的榜单、App 信息和评论，回答一个问题：**哪些赛道里，刚起步的小团队现在就能赚到钱，赚多少，凭什么。**

**体验原则：最小操作。** 所有数字和文字都在后台提前算好、写好，打开网页只做查询和展示，不现场调用大模型。

方法（怎么归赛道、怎么把名次换成钱、怎么算站稳、简报怎么写）在 `docs/market-method.md`。

## 2. 范围

- **国家**：`us` 美国、`cn` 中国、`jp` 日本。
- **榜单**：免费榜、付费榜、畅销榜，各前 100 名，每天一份。
- **品类**：总榜（`0`）加 20 个品类，ID 都验证过：
  效率 6007、商务 6000、教育 6017、健康健美 6013、医疗 6020、财务 6015、工具 6002、图形和设计 6027、摄影与录像 6008、生活 6012、开发者工具 6026、参考资料 6006、美食佳饮 6023、旅游 6003、购物 6024、社交 6005、新闻 6009、图书 6018、音乐 6011、娱乐 6016。
- **不做**：游戏、Google Play、多用户、实时数据、付费数据源。总榜里的游戏照存，不算收入、不抓评论。

## 3. 数据源

实测的可用性、字段和限制在 `docs/apple-endpoints.md`。

| 要什么 | 接口 | 备注 |
|---|---|---|
| 榜单 | `itunes.apple.com/{cc}/rss/top{free,paid,grossing}applications/limit=100/genre={id}/json` | 唯一有品类榜和畅销榜的接口。失效时总榜的免费榜、付费榜改用 Marketing RSS，并在日志里写明 |
| App 详情 | `itunes.apple.com/lookup?id=…&country={cc}` | 一次 100 个 |
| 副标题、内购价格 | `apps.apple.com/api/apps/v1/catalog/{cc}/apps/{id}` | 商店网页自己用的接口，免 token |
| 评论 | `apps.apple.com/api/apps/v1/catalog/{cc}/apps/{id}/reviews` | 每页 20 条，按时间倒序，能翻到全部历史 |
| 搜索 | `itunes.apple.com/search` | 数一个赛道近一年上架了多少同类 |

旧版 RSS 的 robots.txt 不允许自动化访问。本项目是个人低频使用，但要做到：同一主机的请求间隔 ≥ 1 秒（`apps.apple.com` ≥ 3 秒），失败时指数退避重试，设置合理的 User-Agent。

## 4. 架构

```
GitHub Actions  daily.yml，每 6 小时触发，每天采一次
  ├─ charts（每国一台机器）：charts → apps
  ├─ markets：money → presence → markets → health          不调 AI，榜单采完就算
  ├─ reviews（每国一台机器）：store → reviews
  └─ markets-again：按新抓到的评论再算一遍
                      │
本机 launchd  每 30 分钟看有没有待办（scripts/insights-agent.sh）
  └─ 归赛道、写名字说明、查供给、写简报、每周摘要、竞品提醒     用本机的 Cursor 和 Claude 订阅
                      ↓
              Railway Postgres
                      ↑ Hyperdrive
Cloudflare Pages + Pages Functions   ci.yml，推送 main 后检查通过就发布
  └─ Cloudflare Access 登录保护，只允许我自己访问
```

全部用 TypeScript（strict），pnpm workspaces：

```
packages/shared   表结构（Drizzle）、共用的计算、配置加载
apps/pipeline     src/cli.ts 采集；src/insights/cli.ts 赛道流水线
apps/web          前端（Vite + React + Tailwind）；functions/ 是接口
drizzle           数据库迁移
scripts           本机定时任务、数据库账号、把线上数据拉到本地
config            手工定的开发者类型、赛道初始目录
config.yaml       所有可调参数，每项带注释，加载时校验
```

外部输入（Apple 返回、模型返回、配置、接口参数）都用 zod 校验。

## 5. 采集

1. **charts**：3 国 × 21 × 3 张榜，一张一行存完整的排名数组。名次和走势都从这里算，没有单独的排名表。
2. **apps**：当天在榜的和追踪名单里的 App 批量查详情，更新 `apps`，每天记一次评分（`app_rating_daily`），出现新版本记一行（`app_versions`）。
3. **store**：商店页的副标题和内购价格。追踪名单每天抓，赛道里要比价格的每周抓一遍；有变化就记进 `app_store_changes`。
4. **reviews**：先抓追踪名单和刚开始赚钱的新人，再抓各榜前 20 名，都是每天；其余在榜的每 7 天轮到一次。遇到已入库的评论就停。第一次进入范围时回填 400 条，标了 `full_history` 的翻完全部历史。

每个阶段都能重复运行，单个条目失败不影响整体，结果写进 `job_runs`。`--resume` 只补今天（北京时间）还没采完的：榜单缺哪张补哪张。GitHub 的定时任务会晚几小时甚至漏一天，所以一天触发四次。

## 6. 数据

表结构以 `packages/shared/src/schema.ts` 为准，每张表、每个不直白的列都有注释。

| | 表 |
|---|---|
| 采来的 | `chart_snapshots`、`apps`、`app_rating_daily`、`app_versions`、`app_store_changes`、`reviews`、`review_crawl_state`、`store_presence` |
| 算出来的，每天整表重算 | `app_money`、`market_stats`、`insight_cache` |
| 模型写的 | `markets`、`app_markets`、`developers`、`market_supply`、`market_briefs` |
| 我标的 | `favorites`、`favorite_reviews`、`market_marks` |
| 运行记录 | `job_runs`、`digests`、`alerts_sent` |

`archive` 这个 schema 里是 2026-12-26 停用的旧方法留下的、带我自己标注的表，不再读写。

## 7. 网页

默认中文，评论显示原文（要看中文用浏览器插件，入库时标好语言让插件跳过中文）。筛选条件同步到地址里。桌面优先，手机也能看。

| 页面 | 回答什么 |
|---|---|
| 赛道 `/` | 小团队现在在哪里赚到了钱：一张图、一份列表，这 7 天变了什么 |
| 赛道详情 `/m/:id` | 谁在付钱、近一年上架多少站稳几个、每个新人不一样在哪、怎么收费、用户抱怨什么、风险。能标「关注」「不做」 |
| 新人 `/new` | 上架一年内、每月赚到 $2,000 以上的小团队 App |
| 跟踪 `/track` | 关注的赛道、竞品（`config.yaml` 的 `watch`）、收藏的 App 和评论 |
| 榜单 `/charts` | 每张榜的前 100 名和名次变化；新上榜、急升、低分高排名 |
| App 详情 `/app/:id` | 收入、排名、评分走势，价格，截图，评论原文 |

```
GET  /api/meta                                  国家、品类、可用日期
GET  /api/markets、/api/markets/:id             赛道列表、详情
GET  /api/newcomers                             新人
GET  /api/watch?country&ids                     竞品和近 30 天动态
GET  /api/charts?country&genre&chart&date       榜单
GET  /api/apps/:id?country                      App 详情
GET  /api/apps/:id/ranks?country                走势
GET  /api/apps/:id/reviews?country&rating&text&sort&page   评论
GET  /api/search?q                              搜赛道、App、开发者
GET、POST /api/favorites、/api/review-favorites  收藏
POST /api/market-marks                          关注、不做
```

### 密钥和权限

| 变量 | 用途 | 放在哪 |
|---|---|---|
| `DATABASE_URL` | 采集和分析用的读写账号 | GitHub Secrets；本机 `.env` |
| `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID` | 发布网站 | GitHub Secrets |
| `DIGEST_EMAIL` | 每周摘要发给谁 | 本机 `.env` |
| Hyperdrive 绑定 | 网站连数据库 | Cloudflare 项目配置 |

网站用两个数据库账号：`app_radar_ro` 只读；`app_radar_feedback` 只能读写「我标的」那三张表。接口的中间件校验 Cloudflare Access 签发的 JWT。

## 8. 决策边界

### 固定约定（要改先问我）

| 类别 | 内容 |
|---|---|
| 范围 | 三国、20 个品类加总榜、三种榜单、前 100 名，不含游戏 |
| 体验 | 内容在后台提前生成，网页只查询；默认中文 |
| 页面 | 赛道 · 新人 · 跟踪 · 榜单，赛道是首页 |
| 组件 | GitHub Actions、Railway Postgres、Cloudflare Pages + Functions + Access、本机的 AI 订阅。不用按量付费的模型接口 |
| 数据 | 榜单按每天一行存完整排名数组；评论按 ID 去重、存原文；运行记录写进 `job_runs` |
| 抓取 | 限速、退避重试、接口失效时降级并写明 |
| 安全 | 密钥只放环境变量；网站的数据库账号按最小权限分开；网站必须登录 |

### 由你决定

依赖库、索引和列类型、批量和限速的具体数值、模块划分、日志、缓存、测试范围、提示词的写法、配色排版、定时的具体时间。

### 停下来问我

- 某个数据源不可用，或者数据和文档差别很大；
- 数据库增长明显超出预期，或者需要引入新的付费服务；
- 某个固定约定很难做到，或者明显不合理。

## 9. 已知风险

1. 旧版 RSS 随时可能失效，品类榜和畅销榜都靠它，没有替代。整体失效时任务日志写 `LEGACY_RSS_DOWN` 并记失败。
2. 榜单当天没采到就再也补不回来。
3. 收入是按名次估的：美国典型误差 1.6 倍，日本、中国可能到 3 倍。

## 10. 常用命令

```
pnpm pipeline run --stage charts --country us --genre 6007 --dry-run   采集，不写库试跑
pnpm pipeline report                各表体积、最近的运行
pnpm insights status                赛道流水线的现状
pnpm insights run --steps …         单独跑几步，步骤见 apps/pipeline/src/insights/cli.ts
pnpm typecheck && pnpm test && pnpm build
pnpm db:pull                        把线上数据拉到本机
cd apps/web && pnpm preview         用本机数据看网站（localhost:8788）
pnpm db:generate && pnpm db:migrate 改表结构：先生成，检查 SQL，再执行；CI 不自动执行
scripts/insights-agent.sh status    本机定时任务
```
