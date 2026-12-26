# TWTcards 后端服务（SQLite 数据库 + 卡片识别）

这是 TWTcards 的后端：一���基于 Node 22 内置 `node:sqlite` 的本地数据库服务，同时提供卡片识别代理。

**零 npm 依赖** —— 数据库用的是 Node 22 自带的 `node:sqlite`，不需要编译原生模块，也不需要联网安装任何东西。

## 本地启动

```bash
npm run api
```

首次启动会自动建库并灌入演示数据；种子账号初始凭证随机生成并在控制台打印一次（也可用 `TWT_SEED_ADMIN_PASSWORD` / `TWT_SEED_DEMO_PASSWORD` / `TWT_SEED_PAYMENT_PIN` 注入）。

可选环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | 监听端口 |
| `TWT_DB_PATH` | `api-server/data/twtcards.db` | 数据库文件路径 |
| `TWT_ALLOW_RESET` | 未设置 | 设为 `1` 才开放 `POST /api/reset`（见下文） |
| `TWT_RESET_TOKEN` | 未设置 | `/api/reset` 请求头令牌；未设置时重置不可用 |
| `ALLOWED_ORIGIN` | localhost 开发源 | 允许的跨域来源（确切来源，逗号分隔；`*` 无效） |
| `TWT_SEED_ADMIN_PASSWORD` | 随机生成 | 首次种子管理员初始密码 |
| `TWT_SEED_DEMO_PASSWORD` | 随机生成 | 首次种子演示账号初始密码 |
| `TWT_SEED_PAYMENT_PIN` | 随机生成 | 首次种子支付密码 |

卡片识别的云端厂商 Key 不走环境变量：管理员登录后台在「识别 API」中填写，保存在数据库。本地代理识别已移除，只保留百炼 / DeepSeek / OpenAI 兼容云端厂商。

除登录、注册、`/health` 外，接口都要求 `Authorization: Bearer <sessionToken>`（登录成功返回，服务端只存哈希，7 天过期）。SSE 先 `POST /api/events/ticket` 换 60 秒一次性 ticket，再连 `GET /api/events?ticket=...`。

## 数据接口

### GET /health

只返回 `{ "ok": true }`，不泄露数据库路径与配置。

### GET /api/state

需登录。返回全量业务状态（不含会话态 `currentUserId`）。

### POST /api/command

执行业务命令（登录/注册除外均需会话，`actorId` 以会话用户为准，自报不一致返回 403）。服务端在**单个事务**内完成「读当前状态 → 校验规则 → 写库」，
因此余额扣减、库存扣减、出价校验都是原子的，多个浏览器同时操作也不会互相覆盖。

请求：

```json
{ "type": "buyShopItem", "actorId": "u-buyer", "payload": { "id": "i-basic", "quantity": 1 } }
```

成功返回受影响实体的增量补丁：

```json
{ "ok": true, "data": { "patches": { "users": { "upsert": [], "remove": [] } }, "result": { "orderId": "o-xxx" } } }
```

业务校验不通过返回 `409` 与中文错误文案：

```json
{ "ok": false, "error": "TB 余额不足" }
```

支持的命令类型见 `src/lib/domain.ts` 的 `ICommandType`。

### GET /api/settings · POST /api/settings

仅管理员。读写应用设置（识别 API 配置等），存放在 `settings` 表。

读取时识别 API Key 会脱敏为 `****尾4位`；保存时若提交的仍是脱敏占位（未修改），服务端保留库中原 Key。

### POST /api/recognize-card

需登录的云端卡片识别代理。普通用户只提交图片，配置以管理员保存的为准；管理员连接测试可带 `provider` / `baseUrl` / `apiKey` / `model` 覆盖项，但覆盖到其它地址时必须自带 Key，已保存 Key 只发往保存地址或厂商固定地址。`ping: true` 时做一次极短的连通性测试，不需要 `image`。Key 全程不出服务端。

可选参数：

| 参数 | 说明 |
| --- | --- |
| `seriesNames` | 库中已有的系列名。写进提示词，让模型在真实候选里挑，减少臆造系列名 |
| `focus` | 针对性二次识别：`series` / `attributes` / `personCode`，只问指定部分，省 token 也更聚焦 |

**识别规则写在 `src/lib/recognitionPrompt.ts`**，与前端解析规则（`src/lib/recognitionMap.ts`）同源。卡面版式来自《TWT智能识别卡面基础信息功能》：

- 卡面由 4 条（部分 5 条）横线分隔成 5～6 行；
- 第一行＝卡面系列：纯绿横线＝经典（绿），荧光黄＝经典（金），其余系列在卡面上有文字标注；
- 倒数第二行＝属性：裸数字是能力值，（+X）是强化，红色空心三角内数字是进阶，绿色空心圆内数字是突破（部分卡面印作「特训」，同一数值位）；
- 最后一行＝人员代号，它就是交易时填写的「卡片代号」（纯数字，1-9999）。

服务端只做转发与 JSON 抽取；结构化归一化、系列模糊检索在浏览器侧完成（`src/lib/recognition.ts`）。

### POST /api/reset

把数据库重置为初始演示数据。

> ⚠️ **这个接口会 DELETE 全部业务表再灌种子数据，对正在用的库执行等于清空数据。**
>
> 因此默认**关闭**，要用得同时满足三个条件：
>
> 1. 服务以 `TWT_ALLOW_RESET=1` 启动；
> 2. 服务已配置 `TWT_RESET_TOKEN`，请求带正确的 `X-TWT-Reset-Token` 请求头；
> 3. 请求带管理员登录会话。重置后旧会话全部失效，新初始凭证打印在服务端控制台。
>
> ```bash
> curl -X POST http://127.0.0.1:8787/api/reset \
>   -H "Content-Type: application/json" \
>   -H "X-TWT-Reset-Token: twt-reset" \
>   -d '{}'
> ```
>
> e2e 测试请用隔离实例（`npm run api:test`），**不要**对开发库调用本接口。
>
> **历史事故**：2026-10-30 跑 e2e 脚本时默认打开发库（8787），真实数据被清空，
> 事后靠 SQLite 页级残留取证才捞回大部分内容。现在已加上述两道保险 + 覆盖前自动备份。

## 数据备份与恢复

### 自动备份

`writeState()`（整表覆盖）执行前会自动把当前库快照到 `api-server/data/backups/`，
保留最近 10 份。所以任何一次重置之前的状态都还在。

```bash
npm run db:backup        # 手动备份当前库
```

### 手工恢复

```bash
# 1. 从备份目录挑一份，恢复到开发库
cp api-server/data/backups/twtcards-<时间戳>.db api-server/data/twtcards.db

# 2. 或从「页级残留」里捞回被覆盖但仍在文件字节里的旧行
npm run db:recover       # 等价于 node scripts/restore-data.mjs
```

`scripts/recover-v3.mjs` 是取证工具：按 B-tree 定位每张表的 leaf 页，
在页内空闲区按 record 格式解析被 `DELETE` 掉但字节仍残留的行，
并用列语义校验排除误判。`scripts/restore-data.mjs` 负责把结果写回库。

## 架构：业务规则只写一遍

`src/lib/domain.ts` 是**前后端共用的规则层**：

- 前端通过 Vite 引入它
- 后端通过 Node 22 的类型剥离（`--experimental-strip-types`）直接加载同一个 `.ts` 文件

所以「前端校验通过、后端却拒绝」这类不一致从根上不可能发生。
规则层是纯逻辑，不碰 DOM、不碰 `localStorage`、不使用 Node 专属 API。

## 数据库结构

| 表 | 说明 |
| --- | --- |
| `users` | 用户、余额、VIP、密码哈希、封禁状态 |
| `series` | 卡面系列 |
| `trades` | 交易挂单 |
| `shop_categories` / `shop_items` | 商城分类与商品 |
| `orders` | 订单 |
| `auctions` / `bids` | 拍卖与出价 |
| `mails` | 站内邮件 |
| `settings` | 识别 API 等应用设置 |
| `app_meta` | 预留的元数据表 |

要点：

- 每个业务集合一张表，主键即业务 id
- `specials` / `addons` 等数组以 JSON 文本存储，布尔字段用 0/1
- 关键查询路径建了索引（`trades.sellerId`、`orders.buyerId`、`bids.auctionId` 等）
- 开启 WAL 日志模式，写入性能好、崩溃可恢复

## 常用操作

```bash
npm run api        # 启动服务
npm run api:test   # 启动隔离测试实例（独立端口 + 独立库，退出自动清理）
npm run db:reset   # 重置数据库为演示数据（会先自动备份）
npm run db:backup  # 手动备份数据库
npm run db:recover # 从页级残留里捞回被覆盖的旧数据
npm run test:db    # 运行数据库集成测试
```

## 部署说明

- 需要 Node.js 22+（`node:sqlite` 从 22.5 开始提供）
- 服务默认监听 `0.0.0.0`（方便局域网/手机访问）；只允许本机时用 `HOST=127.0.0.1` 收回
- 整个数据库就是一个文件，备份直接复制 `api-server/data/twtcards.db` 即可
- 若要换 PostgreSQL，只需把 `api-server/db.mjs` 的读写换成对应驱动，`src/lib/domain.ts` 不用动
