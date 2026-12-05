# F15 收件与草稿箱

用户可点工作台左侧栏底部的「邮箱接入教程」，查看 QQ、Gmail、网易、Yahoo、iCloud 和企业邮箱的设置，以及草稿箱操作。网站教程随界面语言打开，由 [中文版](./mailbox-setup.md)和 [英文版](./mailbox-setup.en.md)的 Markdown 构建。

在[本机工作台](../F10/README.md)的「收件箱」切换 QQ 邮箱、Gmail、其他/企业和 WhatsApp。四个通道分别显示在线状态，切换时已连接的通道继续同步。QQ 和其他邮箱使用 IMAPS 993。Gmail 优先使用 Google OAuth 和 Gmail API，应用专用密码仍可作 IMAP 备用入口。

「其他/企业」支持自动识别 163、126、yeah.net、Foxmail、新浪、搜狐、阿里云个人邮箱、Yahoo、iCloud 和 Zoho 的常见域名。企业或自建邮箱填写提供商给出的公网 IMAP 域名，例如 `imap.exmail.qq.com` 或 `imap.qiye.aliyun.com:993`，并输入授权码或邮箱密码。微软个人 Outlook/Hotmail 需要现代认证，该入口使用 IMAP 登录凭证。

IMAP 连接要求域名解析结果全为公网单播 IP，固定连接已校验的地址，并由 TLS 校验服务器证书和原始域名。端口固定为 993。网易邮箱登录后发送 IMAP ID，并支持识别 Modified UTF-7 的「草稿」及「草稿箱」目录。

可在页面手动连接。仅在浏览器经环回地址直连、且请求没有反代头时，服务端才使用开发机 `demo/.env` 的默认邮箱。公网访客自行登录。以下均为本机联调占位符。

```dotenv
QQ_MAIL_ADDRESS=your-account@qq.com
QQ_MAIL_AUTH_CODE=your-qq-imap-auth-code
GMAIL_ADDRESS=your-account@gmail.com
GMAIL_APP_PASSWORD=your-google-app-password
CUSTOM_MAIL_ADDRESS=sales@163.com
CUSTOM_MAIL_AUTH_CODE=your-custom-mail-auth-code
CUSTOM_IMAP_HOST=
WHATSAPP_VERIFY_TOKEN=your-webhook-verify-token
WHATSAPP_APP_SECRET=your-meta-app-secret
```

## Gmail OAuth

1. 在 [Google Cloud Console](https://console.cloud.google.com/apis/library/gmail.googleapis.com) 选中项目并启用 Gmail API。
2. 在 Google Auth Platform 配置应用信息和受众。用测试模式时，把做联调的 Gmail 账号加入测试用户。权限选择 `https://www.googleapis.com/auth/gmail.readonly` 和 `https://www.googleapis.com/auth/gmail.compose`。授权后，在收件箱选中来信并完成体检，就能创建草稿，或在「通过 Gmail 发送」中核对发件人、收件人、主题和正文后确认发送。 [Gmail API 权限](https://developers.google.com/workspace/gmail/api/auth/scopes)
3. 建立 **Web application** 类型的 OAuth 客户端。将下面的回调加入已授权重定向 URI，并在工作台后端配置相同的值。公网部署时，使用实际访问工作台的 HTTPS 域名。Google 允许本机环回地址用于开发。 [Google Web OAuth](https://developers.google.com/identity/protocols/oauth2/web-server)

```dotenv
GMAIL_OAUTH_CLIENT_ID=your-web-client-id.apps.googleusercontent.com
GMAIL_OAUTH_CLIENT_SECRET=your-web-client-secret
GMAIL_OAUTH_REDIRECT_URI=http://127.0.0.1:8791/mail-api/gmail/oauth/callback
```

启动一体化工作台后，使用上面登记的同一地址访问页面，进入「收件箱 → Gmail → 通过 Google 授权连接」。选择测试账号，同意两个权限并等待收件箱加载。选择测试邮件走通体检和草稿保存，再到 Gmail 核对草稿与已发送列表。刷新页面应恢复连接。退出会清除工作台的 Gmail 会话和服务端保存的刷新令牌。Google 账号侧的授权可以在 Google 账号中管理。

公开部署时，OAuth 回调日志应省略查询参数。Gmail 的这两个权限属于受限权限，公开使用须按 Google 的流程完成验证。

## 邮箱收件与草稿

页面每 30 秒同步各邮箱最近 20 封邮件。支持纯文本和转换为纯文本的 HTML，过大的邮件跳过。Gmail OAuth 使用原邮箱会话 ID 归组。IMAP 按相同发件人和归一化主题合并 14 天内的邮件。可按全部、待处理、已处理筛选。

点选来信后体检，核对回复并将其写入对应邮箱草稿箱。已知网页邮箱会显示跳转入口，自建邮箱请在客户端核对收件人、主题和正文后发送。草稿绑定所选来信，正文修改后需重新选信恢复绑定。写入待确认时先查看草稿箱，再决定是否重试。

每个浏览器按 QQ、Gmail、其他/企业三个通道分别记住登录。Gmail OAuth 使用 HttpOnly 会话 Cookie，IMAP 会话使用浏览器存储。授权凭证由 Fernet 加密，存于 `F15/.mail-vault/`。会话可在浏览器刷新或重启同一实例后恢复。会话库保存草稿写入、发送与结果待确认状态。发送结果待确认时先查看 Gmail 已发送，避免重复回复。邮件正文缓存留在服务端内存。

点「退出 / 换号」会销毁该会话并清空表单。到期或 IMAP 授权被拒也会撤销会话。同一邮箱重新授权会撤销该邮箱的旧令牌。由同一服务进程重新授权时保留该邮箱的草稿去重记录。

## WhatsApp 手机扫码与消息同步

在 `demo/` 执行一次 `npm ci` 安装 Node 运行依赖。前端构建后，仍用 `python -X utf8 -m F10.serve --port 8791` 启动。进入「收件箱 → WhatsApp → 扫码关联 WhatsApp」，在手机 WhatsApp 的「设置 → 已关联的设备 → 关联设备」扫描。连接期间每 2 秒查看扫码状态，已关联后每 4 秒同步列表，切到其他收件通道也继续轮询。

发起扫码的浏览器在请求前保存会话令牌，刷新后可以继续读取自己的二维码。每个部署仍限一个扫码设备。另一个浏览器会收到占用提示。发起者可取消尚未完成的扫码，或断开已关联设备后交给下一位使用。

扫码桥接使用 Baileys 的多设备协议。Python 按需启动 Node，并经 stdin/stdout JSONL 交换状态与消息。桥接没有监听端口，Python 退出后桥接进程随之退出。代理按 `WHATSAPP_PROXY`、`HTTPS_PROXY`、`HTTP_PROXY`、`ALL_PROXY`、Windows 系统手动代理的顺序选取有效 HTTP(S) 地址。均未配置时直连。

设备凭据和浏览器归属哈希默认位于 `demo/F15/.whatsapp-auth/`，两份交付目录均通过 Git 忽略。扫码浏览器保存随机令牌，再打开 WhatsApp 面板时可恢复设备。其他浏览器只会看到占用提示和共享演示消息。扫码等待超过 90 秒后，其他浏览器可重新发起关联。

「断开关联」只允许原扫码浏览器或环回直连管理员执行。成功后清除设备凭据、归属记录和内存中的扫码消息，下一位访客可以重新扫码。手机离线时可在 WhatsApp 的「已关联的设备」确认移除。若升级前已经扫码，需环回直连管理员先断开旧关联，再用页面二维码绑定浏览器。用 `KANSHAN_WA_AUTH_DIR` 指定目录时，请使用服务账号的独立私有目录。

桥接接收有正文的私聊及发给自己的消息，支持文本以及图片、文件附言，初始历史最多保留最近 25 条。仅有 LID 的消息也能显示和体检。扫码、Webhook、模拟来信按消息 ID 去重并共用最新 50 条的内存列表。扫码关联只接收消息，发送仍由业务员打开 `wa.me` 核对草稿并亲自点击发送，预填入口需要明确的国际手机号。

## WhatsApp Business Cloud API 和本机接口

| 方法及单端口地址 | 行为 |
| --- | --- |
| GET /mail-api/whatsapp/webhook | 校验 hub.mode 和 hub.verify_token，成功时以纯文本返回 hub.challenge，失败返回 403 |
| POST /mail-api/whatsapp/webhook | 验证原始请求体的 X-Hub-Signature-256，接收文本消息，按消息 ID 去重 |
| POST /mail-api/session | 校验同源 Origin 与 X-Session，返回当前账号元数据。失效时返回 401 |
| POST /mail-api/whatsapp/list | 校验同源 Origin。持匹配 X-WA-Session 的浏览器可恢复扫码设备并读取二维码、设备账号及扫码私聊 |
| POST /mail-api/whatsapp/simulate | 校验同源 Origin，注入一条虚构德班买家消息 |
| POST /mail-api/whatsapp/qr/start | 校验同源 Origin，返回二维码状态和 waSessionToken。设备被其他浏览器占用时返回 409 |
| POST /mail-api/whatsapp/qr/disconnect | 校验同源 Origin 与浏览器归属，环回直连管理员可断开旧绑定 |

已配置的 Meta Webhook 消息进入该实例的共享收件队列。对外演示使用模拟消息，个人 WhatsApp 私聊走扫码关联。

独立 F15 的原生路径省略 /mail-api，Vite 会代为转发。Meta 订阅需使用可从公网访问的 HTTPS 回调，只映射 Webhook 路径，配置 WHATSAPP_VERIFY_TOKEN 和 WHATSAPP_APP_SECRET，并订阅 messages 字段。缺少 App Secret 时，Webhook POST 仅用于环回联调，须提交匹配的 X-Whatsapp-Verify-Token。页面上的「模拟买家来信」可直接演示体检及回复预填。当前收件队列在进程内按时间保留最新 50 条，去重覆盖保留窗口，重启后清空。[Meta Webhook 示例](https://github.com/fbsamples/whatsapp-api-examples)

点选消息即发起体检，也可粘贴聊天记录。模型请求使用脱敏内容，反馈 JSON 仅保存规则、原因等反馈元数据。

先构建 F11，再运行 `python -B -m unittest F10.test_serve F15.test_server`。测试覆盖模拟 IMAP、三邮箱会话隔离、网易 ID 和中文草稿箱、自定义主机 DNS 与 TLS 参数校验、草稿追加、Webhook 挑战、签名、收件、去重和同源限制。真实邮箱和公网 Meta 回调需用团队测试账号单独验收。
