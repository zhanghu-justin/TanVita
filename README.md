# TanVita

2027 荷比海外实践的签证准备看板。队员使用姓名和密码登录，管理员使用邮箱和密码登录。普通队员可以修改自己的进度，协作编辑可以管理任务和全队进度，管理员还可以分配队员账号。

## 本地开发

需要 Node.js 20.9 或以上版本、npm 和 PostgreSQL。运行 `npm ci` 后启动 `npm run dev`。在 `.env.local` 中设置以下变量。

| 变量 | 用途 |
| --- | --- |
| `DATABASE_URL` | PostgreSQL 连接串。使用 Neon 时可填写 pooled 连接串。 |
| `BOARD_ADMIN_EMAIL` | 看板管理员登录邮箱。 |
| `BOARD_ADMIN_PASSWORD` | 至少 20 位的独立管理员密码。 |

Windows PowerShell 若无法执行 npm 脚本，可用 `npm.cmd` 替代 `npm`。

## 数据导入

在已授权的原站登录会话中获取 `/api/board` 的 JSON 响应，保存到仓库外。快照包含 `members`、`tasks` 和 `completions`。将快照导入新数据库。

```sh
node --env-file=.env.local scripts/import-board.mjs /path/to/board.json
```

也可将完整的 JSON 快照作为 Render 的 `BOARD_SEED_JSON` 环境变量，程序首次连接数据库时会进行一次事务性导入。成功后可以移除该变量。现有任务和进度会保存在数据库里。管理员通过「协作权限」分配队员的邮箱和密码。

如需一次性导入指定队员账号，可设置 BOARD_MEMBERS_JSON，其值为包含 name 和 email 的 JSON 数组。导入按姓名匹配已有队员，新增队员列在「队伍成员」组中。每位导入队员的初始密码为本人邮箱。导入成功后可删除该环境变量。

## Render 部署

在 Render 服务的 Environment 页面配置上述变量。对于 Render Web Service，`RENDER_EXTERNAL_URL` 由平台提供。生产构建和启动使用 `npm run build` 与 `npm run start`。本地可运行 `npm run lint` 检查代码。

本项目使用 [MIT 许可证](LICENSE)。
