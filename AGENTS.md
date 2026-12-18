# dsh-firecrawl 开发约定

`@firecrawl/dsh-firecrawl` 为 DSH 提供 Firecrawl search 与 fetch provider。根入口注册 search，`/fetch` 独立注册 fetch，因此可以保留另一个 search provider。`/bundle` 入口作为薄封装供 `dsh.bundle`（`cordis.patch.yml`）挂载，按 `search.enabled`（默认 `false`）与 `fetch.enabled`（默认 `true`）独立启停子插件；两项均关闭时不注入 `web` 也保持 `active`。

## 边界

- `cordis.patch.yml` 只插入单个 `id: firecrawl` 行（`@firecrawl/dsh-firecrawl/bundle`），不修改 `ctx.web` 的 provider 选择；`.` 与 `./fetch` 入口保持向后兼容。
- 调用方拥有 provider 选择、凭据与部署配置。
- fetch provider 必须可回收：注册 `ctx.web` 的 dispose 型 provider，发送 `POST /v2/scrape`，返回带页面 HTTP 状态的解码 HTML/文本，并按 `maxBodyChars`（默认 100000）截断正文；网络/API 错误与取消转为类型化 Web 错误。
- 凭据来自 `apiKey` 配置或启动环境的 `FIRECRAWL_API_KEY`。不要把凭据写入日志、错误信息或模型可见输出。
- **不要宣称第三方访问或数据处理保证**：Firecrawl 在其自身基础设施上抓取模型选定的 URL。

## 验证

```sh
pnpm check
```

`pnpm check` = typecheck + test + build + `check:package`。**测试只用 mock API 响应，不打真实 Firecrawl 请求**；针对用户授权 key 的实网集成检查单独安排，走 `pnpm test:e2e` 的独立配置。

## 分支与发布

- 长期发布分支为 `main`，位于 TTTPOB remote `fork`（github.com/TTTPOB/dsh-firecrawl）；本地长期分支必须跟踪 `fork/main`，不跟踪第三方上游。
- 开发和测试使用独立分支或 worktree。
- 发布前先合并到长期分支并 push，等待分支 CI（`.github/workflows/ci.yml`）通过。
- 仅从长期分支上的提交，通过 GitHub Actions Release workflow（`.github/workflows/release.yml`）发布；tag 和 Release 资产不可变，不上传本地构建。
- 本机约 13 GB 内存，本地只跑本仓库相关的 scoped 检查；重型全仓检查交给 CI。
