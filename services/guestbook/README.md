# 星轨留言服务

访客在星轨里填写昵称和正文。阅读使用 GitHub 的公开 Issues API。接收服务把每条留言保存为原始仓库的一条 Issue，并添加 `starorbit-guestbook` 标签。昵称由访客填写。仓库维护者可以编辑或删除留言，移除标签会将其从软件列表中撤下。

维护者控制台已核对 Workers Free（$0）。本次部署仅使用 workers.dev 地址及限流绑定。

## 公开接收服务

1. 在维护者的 Cloudflare 账户部署本目录的 Worker。在拥有 Wrangler 的环境执行 `wrangler deploy --config services/guestbook/wrangler.jsonc`。
2. 为 StarOrbit 仓库创建限于该仓库、Issues 可读写的细粒度 GitHub 令牌，通过 `wrangler secret put GITHUB_ISSUES_TOKEN --config services/guestbook/wrangler.jsonc` 的交互提示输入。密钥只保存在服务端。仓库需要开启 Issues 并建有 `starorbit-guestbook` 标签。
3. 将部署返回的 HTTPS 地址加上 `/messages`，填入源码的 `src/guestbook-config.json` 的 `endpoint`，再构建桌面与网页版。访问服务时携带正式网页的 Origin，GET 返回 ready，POST 成功返回 GitHub 的留言编号。

维护者应在专用令牌到期前轮换凭据，保留 StarOrbit 单仓库的 Issues 读写与 Metadata 只读权限，并按第 2 步更新 Worker Secret。

昵称最多 32 个 UTF-16 单元，正文最多 600 个。网络中断时浏览器保留草稿，可先刷新确认是否已收到。服务对每个来源地址每分钟最多接收两条，另有每个 Cloudflare 接入点每分钟二十条的总量限制。
