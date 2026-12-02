# F10 本机验收

## DeepSeek 云端模型

按 [项目首页](../README.md) 安装依赖，在 demo 目录用 PowerShell 启动，再打开 [DeepSeek 工作台](http://127.0.0.1:8791/)。页面、邮箱和模型 API 由同一进程提供。可在 `demo/.env`（已被 Git 忽略）中配置 `DEEPSEEK_API_KEY=...` 与 `KANSHAN_MODEL_PROVIDER=deepseek`，启动时自动读取，可省略 `--deepseek`。显式指定 `--deepseek` 时，如果进程环境和 `.env` 均未提供密钥，交互终端会提示隐藏输入。

```powershell
python -X utf8 -m F10.serve --deepseek --port 8791 --build
```

DeepSeek Flash 提取询盘字段并选择草稿措辞。发送给模型的是清洗后的文本或已核对的模板。提取失败时页面提示重试。 [DeepSeek Chat Completions 文档](https://api-docs.deepseek.com/api/create-chat-completion/)

已有构建时可省略 `--build`。若端口已有工作台运行，重复启动会提示现有地址。要换用另一个检出目录的构建，请先在旧进程的终端按 Ctrl+C，再从新目录启动。

本机工作台可从 Git 忽略的 `demo/.env` 读取默认 QQ 邮箱。在原有模型配置下追加以下两行，将占位值换成自己的邮箱地址和客户端授权码。重启后端后，打开或刷新页面会自动连接并同步收件箱。缺少任一配置时可手动连接。仅在本机使用此配置。

```dotenv
QQ_MAIL_ADDRESS=your-account@qq.com
QQ_MAIL_AUTH_CODE=your-client-auth-code
```

升级到四字段带原句的抽取协议时，使用 `--build` 并启动新的 Python 服务。若需要先保留旧进程，可用 `--port 8792`，并从 8792 打开新版工作台。前端构建与旧端口共用目录，切换期间请使用新版服务所在的端口完成体检。

## Ollama 本机模型

用 `--model <name>` 可显式选择 Ollama。使用 `--no-model` 启动可查看界面，体检需要可用的模型接口。[本机健康检查](http://127.0.0.1:8766/health)可查看已加载规则数和模型状态。

前端构建后可运行 `python -m unittest -v F10.test_serve F15.test_server` 验证路由、邮箱和会话。公网部署按本轮要求暂缓。
