# 拾光 · 社区物品互助

[![CI](https://github.com/z-y-m-123/shiguang-community/actions/workflows/ci.yml/badge.svg)](https://github.com/z-y-m-123/shiguang-community/actions/workflows/ci.yml)

拾光让社区成员在一个地方发布寻物信息、回应招领、短期借用或免费赠送物品。失主可以私下核验物品特征，赠送者可以从多位申请人中选定一位，双方都确认后看板才记录一次交接。

![拾光首页与线索筛选](docs/home.png)

## 技术栈

以赠送一件物品为例，发布者在网页上选定申请人，服务端核对身份和物品状态，数据库保证只有一份申请能获批。双方各自确认后，看板才将这次交接计入完成量。

| 模块 | 技术选型 | 如何使用 |
| --- | --- | --- |
| 前端 | React 19、TypeScript、Vite | [互助页面](src/community.tsx)分别展示发布者和申请人的操作与确认进度。[线索列表](src/ui.tsx)用 AbortController 取消过时的筛选请求。 |
| 业务接口 | Node.js、Express 5、Zod | [API](server/app.ts)校验发布和申请表单，按用户身份控制谁能查看回应、审核内容或确认交接。 |
| 登录与会话 | bcryptjs、JWT、HttpOnly Cookie | [登录接口](server/app.ts)用 bcryptjs 核对密码，将有效期为 8 小时的签名令牌写入 Cookie。 |
| 数据一致性 | SQLite、better-sqlite3 | [事务](server/app.ts)将接受申请与关闭其他申请合并为一次写入。[部分唯一索引](server/db.ts)保证同一件物品最多有一份已批准的申请。 |
| 自动化测试 | Vitest、Supertest、Playwright、GitHub Actions | [接口测试](tests/workflows.test.ts)验证竞争申请和重复确认，[双窗口测试](e2e/community.spec.ts)模拟两位用户在刷新页面前后完成交接。 |

## 本地运行

建议使用 Node.js 24 LTS 和随附的 npm。无须配置外部数据库或第三方服务。项目级 `.npmrc` 禁用依赖安装脚本，直接使用 better-sqlite3 随包提供的预编译文件，适用于常用的 Windows、macOS 和 Linux x64 / arm64 环境。

```sh
git clone https://github.com/z-y-m-123/shiguang-community.git
cd shiguang-community
npm ci
npm run dev
```

保持终端运行，打开 [拾光首页](http://127.0.0.1:5173/)。同一命令启动 Vite 和 Express，前端将 `/api` 转发到 [本地 API](http://127.0.0.1:8790/api/health)。关闭终端后可用 `npm run dev` 重启。修改服务端代码后需要重启。

如果只想体验构建好的应用，运行 `npm run build` 后执行 `npm start`，直接访问 [http://127.0.0.1:8790](http://127.0.0.1:8790)。此时 Express 同时提供前端资源和 API。

## 双窗口演示

在普通窗口和隐私窗口分别登录，两个窗口的登录状态相互独立。以下账号和页面中的物品均为本地虚构示例。也可以用常用邮箱注册，密码至少 10 个字符。

| 身份 | 本地邮箱 | 演示密码 |
| --- | --- | --- |
| 示例物品发布者 | member@example.com | welcome2026 |
| 社区管理员 | admin@example.com | moderate2026 |

1. **寻物与招领**。用新账号发布一条拾获信息，在管理员窗口的「内容审核」中通过它。其他成员可提交认领，发布者在「我的发布」里核验。对于寻物信息，成员可以提交目击线索。提交人可以在「我的发布 → 我的回应」中查看处理结果，只有被采纳后才能看到联系提示。
2. **借用与赠送**。用另一个账号申请示例绿萝，发布者在「借用与赠送 → 我的物品」查看并接受申请。发布者先确认，刷新后仍能看到等待对方的状态。申请人再确认，点击「刷新进度」即可看到已完成赠送增加一次。借用品在归还时确认。

![可申请物品和双方确认统计](docs/sharing.png)

## 业务规则和实现

| 场景 | 行为 | 代码 |
| --- | --- | --- |
| 谁可以看什么 | 公开列表仅显示已审核线索。回应正文供提交人、发布者和协助核验的管理员查看。公开接口和回应列表均不返回注册邮箱。 | [接口与访问控制](server/app.ts) |
| 同一物品收到多份申请 | SQLite 事务中锁定物品、接受一份申请并关闭其余申请。部分唯一索引限制每件物品最多一条已批准记录。竞争请求返回 HTTP 409。 | [表和索引](server/db.ts) · [竞争测试](tests/workflows.test.ts) |
| 如何计算完成量 | 双方的确认时间分别记录。单方重复确认保留首次时间，第二方确认后才完成。旧版单方记录不进入统计，过期借用品不再开放申请。 | [交接页面](src/community.tsx) · [双窗口测试](e2e/community.spec.ts) |
| 切换筛选条件或账号 | 切换线索列表时取消前一次请求，退出时清空私有页面状态。搜索将百分号和下划线视为普通字符。 | [线索页面](src/ui.tsx) · [请求封装](src/api.ts) |

```mermaid
stateDiagram-v2
  [*] --> Listed: 发布
  Listed --> Reserved: 接受一位申请人
  Listed --> Expired: 借用期限已过
  Reserved --> OwnerConfirmed: 发布者先确认
  Reserved --> RequesterConfirmed: 申请人先确认
  OwnerConfirmed --> Completed: 申请人确认
  RequesterConfirmed --> Completed: 发布者确认
  Completed --> [*]
```

图中单方确认是界面状态，数据库中的物品仍为 `reserved`。过期状态按截止时间计算。每个借用条目只记录一个借用周期。

## 验证

```sh
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

[GitHub Actions](.github/workflows/ci.yml) 在推送和 PR 时运行这些检查。API 测试使用 Supertest 和内存数据库。端到端测试在 4176 端口启动独立进程，使用构建产物和独立内存数据库，不修改本地演示数据。

## 数据和使用边界

- 默认保存到 `data/shiguang.sqlite`。可参照 [.env.example](.env.example) 设置数据库路径、端口和会话密钥。开发环境未指定密钥时，重启后需重新登录。
- `NODE_ENV=production` 时必须配置随机 `SESSION_SECRET`，使用不含演示账号的独立数据库，并由 HTTPS 反向代理提供访问。此模式不创建演示管理员。当前版本尚未提供生产管理员初始化、邮件验证和集中会话撤销流程。
- 这是面向单个社区的单实例原型。交接统计仅表示双方在应用内确认。截图来自自动化演示，尚未采集真实社区使用数据。
