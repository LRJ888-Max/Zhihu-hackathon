# 询岸 × 知乎 · 工作台运行说明（`demo/`）

本目录包含「询岸 × 知乎」外贸询盘与出海参谋工作台的完整前后端源码、规则与证据库、知乎开放能力集成及自动化门禁测试。产品全景与架构说明见根目录 [README.md](../README.md)。

## 环境要求

- **Node.js 22+**
- **Python 3.12+**

## 1. 安装依赖

在 `demo/` 目录执行：

```bash
npm ci
npm --prefix F11 ci
python -m pip install -r F15/requirements.txt
python -X utf8 -m F10.serve --host 127.0.0.1 --port 8796 --build
```

## 2. 配置本地 `.env`（可选，已被 Git 忽略）

在 `demo/` 下新建 `.env`（占位符请按需替换为自己的凭证）：

```dotenv
KANSHAN_MODEL_PROVIDER=deepseek
DEEPSEEK_API_KEY=your-deepseek-api-key
ZHIHU_ACCESS_SECRET=your-zhihu-access-secret

# 可选：默认邮箱（不配也可在页面直接登录并记住）
QQ_MAIL_ADDRESS=your-account@qq.com
QQ_MAIL_AUTH_CODE=your-qq-imap-auth-code
GMAIL_ADDRESS=your-account@gmail.com
GMAIL_APP_PASSWORD=your-google-app-password
CUSTOM_MAIL_ADDRESS=sales@163.com
CUSTOM_MAIL_AUTH_CODE=your-custom-mail-auth-code
CUSTOM_IMAP_HOST=

# 可选：WhatsApp Webhook
WHATSAPP_VERIFY_TOKEN=your-webhook-verify-token
WHATSAPP_APP_SECRET=your-meta-app-secret
```

- Gmail 优先支持 [Google OAuth](./F15/README.md#gmail-oauth)，也可使用 16 位应用专用密码连接 IMAP。
- 知乎账号登录配置见 [zhihu/oauth.md](./zhihu/oauth.md)。
- 也可通过 `--model <name>` 切换至本机 Ollama。

## 3. 构建并启动单端口服务

```bash
# 首次运行或修改前端后
python -X utf8 -m F10.serve --port 8791 --build

# 日常启动
python -X utf8 -m F10.serve --port 8791
```

浏览器访问 `http://127.0.0.1:8791/`，状态检查见 `http://127.0.0.1:8791/health`。

### 前端热更新开发模式

```bash
npm --prefix F11 run dev
```

打开 `http://127.0.0.1:8767/`。如需联调邮箱/WhatsApp/域名接口，另开终端运行 `python -X utf8 -m F15.server`。

## 4. 公网服务器部署

```bash
python -X utf8 -m F10.serve --host 127.0.0.1 --port 8791 --build
```

推荐配合 Nginx 反向代理提供 HTTPS，保留公网 `Host` 并覆盖转发头，配置示例见 [F10/README.md](./F10/README.md#服务器公网部署指南)。

## 5. 自动化门禁与回归测试

```bash
# 1. 前端构建（生成 F11/dist 与 rule-manifest.json）
npm --prefix F11 run build

# 2. 前端与业务逻辑门禁（F1 / F2 / F11 / F12）
npm test

# 3. 后端服务、多渠道收件与业务工具单测（53 项）
python -B -m unittest F10.test_serve F15.test_server F10.test_team_tools

# 4. 可选：真实 DeepSeek 五语模型同源评测（消耗额度）
$env:KANSHAN_WEB_PORT='8791'
npm run test:model -- --same-origin
```

## 目录速览

- `F1/`–`F9/`：脱敏清洗、十字段抽取、42 条规则引擎、38 条知乎证据与实时搜索、风险分级、五语草稿与安全守门
- `F10/`：单端口同源服务（`serve.py`）、OAuth 流程与团队工具路由（`team_tools.py`）
- `F11/`：五页面 React 工作台（业务概览、宣传获客、询盘体检、询盘跟进、报价成交）与资料库抽屉
- `F12/`：多语言场景回归与模型门禁
- `F13/`–`F15/`：域名初筛与仿冒比对、误报反馈导出、QQ/Gmail/企业邮箱 IMAP + Gmail OAuth + WhatsApp 扫码/Webhook
- `F19/`–`F21/`：宣传获客与来源追踪、分地区市场政策知识库、演示 FOB 报价试算引擎
- `zhihu/`：知乎开放平台搜索、看山直答悬浮助手与知乎 OAuth 登录
