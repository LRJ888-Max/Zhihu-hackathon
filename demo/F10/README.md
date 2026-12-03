# F10 单端口工作台

## 服务器公网部署指南

按 [项目首页](../README.md) 安装依赖，从服务器的 `demo/` 目录启动：

```bash
python -X utf8 -m F10.serve --host 127.0.0.1 --port 8791 --build
```

在服务器运行环境或 `demo/.env` 配置 `DEEPSEEK_API_KEY`。如需启用知乎站内搜索和直答，另配置 `ZHIHU_ACCESS_SECRET`。访客在网页上登录自己的邮箱。监听地址和端口也可通过 `KANSHAN_HOST`、`KANSHAN_PORT` 设置，本机默认监听 `127.0.0.1:8766`。

开放访客使用前，通过 Nginx 配置 HTTPS。反向代理与 Python 同机时，将 Python 的 `--host` 设为 `127.0.0.1`，外部访问只走 443。以下配置中的域名和证书路径需换成服务器自己的值。

```nginx
server {
    listen 443 ssl;
    server_name kanshan.example.com;
    ssl_certificate     /path/to/fullchain.pem;
    ssl_certificate_key /path/to/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8791;
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-Host $http_host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header Forwarded "";
    }
}
```

上例保留浏览器访问的 `Host`，同源校验可直接使用该值。若可信反代必须改写 `Host`，由它覆盖 `X-Forwarded-Host`，并对 Python 设置 `KANSHAN_TRUST_PROXY=1`，仅从环回代理信任该头。可用 `KANSHAN_ALLOWED_ORIGINS=https://kanshan.example.com` 将浏览器来源限制在显式名单，多个来源用逗号分隔。

邮箱会话和 WhatsApp 凭据分别在 `F15/.mail-vault/`、`F15/.whatsapp-auth/`。保持目录由服务账号私有，保留目录才能在进程重启后恢复会话。每份目录由一个工作台进程使用。公网扫码服务一次支持一个设备，详见 [F15 收件与草稿箱](../F15/README.md)。

更新前后端代码后，先构建 F11，再重启承载 F10 的服务。通过公开域名的 `/health` 核对服务与模型配置，使用虚构询盘验证「问问看山」是否返回知乎原帖。

## DeepSeek 云端模型

按 [项目首页](../README.md) 安装依赖，在 demo 目录用 PowerShell 启动，再打开 [DeepSeek 工作台](http://127.0.0.1:8791/)。页面、邮箱和模型 API 由同一进程提供。可在 `demo/.env`（已被 Git 忽略）中配置 `DEEPSEEK_API_KEY=...` 与 `KANSHAN_MODEL_PROVIDER=deepseek`，启动时自动读取，可省略 `--deepseek`。显式指定 `--deepseek` 时，如果进程环境和 `.env` 均未提供密钥，交互终端会提示隐藏输入。

```powershell
python -X utf8 -m F10.serve --deepseek --port 8791 --build
```

DeepSeek Flash 提取询盘字段并选择草稿措辞。发送给模型的是清洗后的文本或已核对的模板。提取失败时页面提示重试。 [DeepSeek Chat Completions 文档](https://api-docs.deepseek.com/api/create-chat-completion/)

已有构建时可省略 `--build`。若端口已有工作台运行，重复启动会提示现有地址。要换用另一个检出目录的构建，请先在旧进程的终端按 Ctrl+C，再从新目录启动。

本机环回直连可以从 Git 忽略的本地配置读取邮箱凭证，支持三路邮箱并行连接。WhatsApp 回调通过同一端口的 GET/POST /mail-api/whatsapp/webhook 提供，GET 保留 Meta 验证 query，POST 对原始请求体验签。所有占位符、独立服务路径和回调说明见 [F15 收件与草稿箱](../F15/README.md)。

现有本机配置中可按需补充以下项目，示例值均为占位符。

```dotenv
GMAIL_ADDRESS=your-account@gmail.com
GMAIL_APP_PASSWORD=your-google-app-password
WHATSAPP_VERIFY_TOKEN=your-webhook-verify-token
WHATSAPP_APP_SECRET=your-meta-app-secret
```

升级到四字段带原句的抽取协议时，使用 `--build` 并启动新的 Python 服务。若需要先保留旧进程，可用 `--port 8792`，并从 8792 打开新版工作台。前端构建与旧端口共用目录，切换期间请使用新版服务所在的端口完成体检。

## Ollama 本机模型

用 `--model <name>` 可显式选择 Ollama。使用 `--no-model` 启动可查看界面，体检需要可用的模型接口。[本机健康检查](http://127.0.0.1:8766/health)可查看已加载规则数和模型状态。

前端构建后可运行 `python -m unittest -v F10.test_serve F15.test_server` 验证同源路由、双邮箱会话与 Meta 回调。公网回调验收需要可达的 HTTPS 地址及 Meta 测试配置。
