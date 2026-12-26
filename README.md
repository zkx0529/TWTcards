# TWTcards

卡牌交易平台：商城、拍卖、交易、站内邮件、管理员后台，带可选的 AI 卡片识别（拍照自动填卡信息）。

- 前端：React 19 + TypeScript + Vite + Tailwind CSS v4 + shadcn/ui
- 后端：Node.js（`api-server/`，零 npm 依赖，用 Node 内置 `node:sqlite` 存数据）
- 识别：云端视觉模型（百炼 / DeepSeek / OpenAI 兼容接口），管理员在后台填写自己的 API Key

## 本地运行

需要 Node.js 22+。

```bash
npm install
npm run dev:all   # 前端 + 管理后台 + API 服务一起启动
```

首次启动会自动建库并灌入演示数据；种子账号的初始密码随机生成，只在服务端控制台打印一次（也可以用 `TWT_SEED_ADMIN_PASSWORD` / `TWT_SEED_DEMO_PASSWORD` / `TWT_SEED_PAYMENT_PIN` 环境变量指定）。登录后请尽快修改初始密码。

只启动后端：`npm run api`（默认端口 8787）。后端环境变量与接口说明见 [api-server/README.md](api-server/README.md)。

## 安全说明

- 登录签发会话 token，服务端只存哈希；除登录/注册/健康检查外，接口都要求登录，设置接口仅管理员可访问。
- 识别 API Key 只保存在服务端数据库，下发前端时脱敏；识别请求的目标地址受厂商白名单约束。
- 数据库文件（`api-server/data/`）包含用户密码哈希与识别 Key，**不要提交到 Git**（`.gitignore` 已覆盖）。
- 当前形态适合本机 / 可信局域网使用；部署到公网前请先加 HTTPS，并评估全量状态下发等产品形态问题。

## 测试

```bash
npm test        # 单元 + HTTP 安全集成测试
npm run typecheck
```

## 目录

```
src/          前端（页面、组件、领域逻辑）
api-server/   后端服务（SQLite、会话认证、识别代理）
tests/        测试
scripts/      启动与备份脚本
public/       静态资源
```

## 声明

本项目中的一切均为虚拟内容：平台内的卡牌、货币（TB）、余额、交易、拍卖、订单等均为程序生成的模拟数据，不对应任何真实物品、真实货币或真实交易，也不构成任何形式的购买、投资或收益承诺。本项目仅用于学习与演示，请勿将其用于真实交易场景。
