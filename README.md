# TanVita

TanVita 提供「2027 荷比实践」签证准备看板的公开入口。队员通过主页链接在 ChatGPT Sites 原站登录，查看和更新任务进度。

## 本地开发

需要 Node.js 20.9 或以上版本和 npm。项目使用 npm 锁定依赖版本，无需数据库或环境变量。

```sh
git clone https://github.com/zhanghu-justin/TanVita.git
cd TanVita
npm ci
npm run dev
```

打开 http://localhost:3000。Windows PowerShell 若无法执行 npm 脚本，可用 `npm.cmd` 替代 `npm`。

## 生产构建

```sh
npm ci
npm run lint
npm run build
npm run start
```

站点需要能够运行 Next.js 服务端的托管环境。可将仓库导入 Vercel，以 `main` 作为生产分支。也可在自己的 Node.js 服务器运行上述生产命令。

## 参与开发

Fork 仓库，在自己的分支提交修改，再通过 Pull Request 提交贡献。

本项目使用 [MIT 许可证](LICENSE)。
