# Vercel 部署

Arrowna 采用单函数部署结构：客户端由 Vercel CDN 提供，`/api/:endpoint` 统一改写到 `api/game.ts`。持久数据存储于 Turso，固定关卡打包进服务端函数。

## 1. 创建数据库

在 [Turso](https://turso.tech/) 创建一个新数据库，在控制台取得 Database URL 和 Authentication Token。每个项目使用独立的数据库和 Token，不要跨项目共用。

也可以通过已安装并登录的官方 CLI 获取：

```sh
turso db create arrowna
turso db show arrowna --url
turso db tokens create arrowna
```

Token 属于秘密，只填到 Vercel 的环境变量中，不要放在代码或使用 `VITE_` 前缀。

## 2. 推送仓库并生成部署链接

将当前项目作为自己的仓库推送。`data/levels.json` 必须提交；本地 `data/*.db*`、`.env`、依赖和构建目录均已忽略。

```sh
npm run deploy:link -- https://github.com/你的账号/Arrowna
```

脚本输出 Vercel 官方 Clone 部署链接，已指定数据库环境变量名称。打开链接并填写：

| 变量                         | 内容                            |
| ---------------------------- | ------------------------------- |
| `ARROWNA_TURSO_DATABASE_URL` | `libsql://…turso.io` 数据库 URL |
| `ARROWNA_TURSO_AUTH_TOKEN`   | 对应数据库的读写 Token          |

也支持整组 `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN`。带 ARROWNA 前缀的一组优先，缺少配对项将明确失败。

Vercel 自动使用项目的 Node.js `24.x`、`npm ci`、`npm run build:vercel` 和 `dist`。无需设置单独前端 API 地址、CORS 或 WebSocket 服务。

## 3. 验收部署

部署成功后，依次验证：

1. `/api/health` 返回 `{"ok":true,"levels":1000}`，证明数据库已连接并初始化。
2. 注册一个账号，完成第一关，排行榜出现该账号。
3. 在另一浏览器或手机使用相同账号登录，看到第二关解锁。
4. 消除几个箭头，在另一个设备刷新，确认保存进度同步。
5. 退出再登录，确认记录保留。

排行榜空白是新数据库的正常状态，没有预置虚假玩家。Vercel 部署预览的域名与正式域名各有独立 cookie，若连接同一个数据库则账号记录共享。

## 故障排查

- **构建提示未配置 Turso**：在 Vercel Production / Preview 对应环境填写完整配对变量后重新部署。
- **接口 503**：核对数据库地址、Token 是否有效、读写权限及数据库网络状态。客户端会保留未同步操作，并在恢复后重试。
- **另一台设备更新了进度**：选择「载入云端进度」以采用服务器版本。避免同时操作同一关卡。
- **已显示通关但切换下一关失败**：等待当前通关自动同步成功；离线时不会跳过保存。
- **本地 3000 端口占用**：使用 `PORT=3100 npm run dev`，不需停止其他项目。

Turso 配置只在服务器使用，代码不会把 Token 放进前端构建。首次 API 请求自动创建表。Vercel 缺少配置时不会使用临时 SQLite 假装持久化。

## 官方资料

- [Vercel Node.js Runtime](https://vercel.com/docs/functions/runtimes/node-js)
- [Vercel Node.js 版本](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions)
- [Vercel Rewrites](https://vercel.com/docs/routing/rewrites)
- [Turso TypeScript SDK](https://docs.turso.tech/sdk/ts/quickstart)

## 关卡库升级

本次完整重建 1000 关，版本升级为 2。首次请求会以事务迁移 `catalog_state`：账号、已解锁进度、已完成成绩和证书保留；旧版未完成局失效并在客户端重开。迁移可安全重复执行，不会清除新版进行中的对局。

请完整部署前后端，并刷新旧页面。API 的 `/api/health` 应包含 `catalogVersion: 2`，`/api/level?id=1` 的 `version` 也应为 2。旧版客户端的开局或进度提交会收到 409 提示刷新，不能把旧箭头编号结算到新版关卡。
