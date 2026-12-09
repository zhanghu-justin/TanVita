# TanVita

TanVita 是一个 Next.js 服务端网页示例。打开首页或点「重新获取时间」，服务器会生成本次请求的时间，页面以北京时间显示。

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