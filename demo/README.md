# 询岸 × 知乎

询岸是给外贸业务员用的询盘工作台。把邮件或 WhatsApp 来信带进来，就能核对买家提出的交易条件、查看风险原句和知乎出处、准备回复，并跟踪同一笔采购后续的消息和订单进度。

[打开公网工作台](https://inquiry.hzzw1998.online/) · [直接进入询盘体检](https://inquiry.hzzw1998.online/#inquiries) · [查看运行状态](https://inquiry.hzzw1998.online/health)

## 直接体验

1. 打开公网首页。业务概览展示待办、最近询单，以及南非、越南和墨西哥的进口税费、准入要求与美元参考汇率。
2. 点击「快速体检」，选择南非、美国、欧盟或菲律宾示例并开始体检。也可以粘贴询盘正文，或从收件箱选一封来信。
3. 从解析结果核对目的国、数量、贸易术语和付款条件。AI 暂时无法返回可用结果时，工作台用规则提取并提示对照原文。命中风险后可直接打开「知乎帖子建议」，或展开风险项查看出处和处理建议。
4. 选择并核对回复语言。Google OAuth 连接的 Gmail 来信可以在工作台预览并确认发送。回复也可以复制或写入来源邮箱的草稿箱。对带明确国际手机号的 WhatsApp 询盘，可以打开 WhatsApp 预填回复。
5. 点击「存为询单」。后续同一邮件线程会推荐追加到原询单，出现买家、商品或目的市场冲突时由业务员确认。已保存的来信会跳转到原询单，归错的消息可拆分后重新体检。

## 工作台功能

| 页面 | 可以做什么 |
| --- | --- |
| 业务概览 | 顶部展示跟进阶段数量，点击筛选询单；查看待办、地区经营参考和最近询单，保留知乎复盘草稿。 |
| 询盘体检 | 接收或粘贴询盘，提取十项字段，查看风险分级、原句和知乎依据，生成中、英、西、法、葡五语回复草稿。 |
| 询盘跟进 | 合并原已存询单与订单跟进。按阶段筛选，默认展示最近三条消息；查看每轮体检、报价入口和成交后的订单进度。 |
| 报价成交 | 用虚构目录试算 FOB 报价，核对起订量、汇率日期和交期，确认后保存带演示标识的报价单。可关联合适的本地询单。 |
| 宣传获客 | 生成写作简报、核验文案、复制发布内容、登记帖子链接，生成专属链接和二维码并核对线索来源。 |
| 规则与政策抽屉 | 在风险详情点击“查看命中规则”，或从地区速览查看政策资料；关闭后回到原业务页面。 |

已存询单和跟进记录保存在当前浏览器的 IndexedDB。风险分级使用 42 条可执行的候选规则，当前均标记为待业务复核。

当前市场在顶部选择并保留，识别到不同询盘市场时提示切换。界面语言在右上角账号菜单设置。跟进阶段“待回复”表示最近消息已体检，不代表系统已经核实买家或业务员的实际回复状态；“报价中”来自已保存报价，“已成交”来自人工登记订单。旧 `#orders` 链接进入合并后的询盘跟进，原本地记录保持可用。

## 团队模块

- [F19 宣传获客](./F19/README.md) 从地区资料生成带来源的简报，核验数字和发布红线。公网工作台支持在平台手动发布后登记链接。稿件与线索保存在当前浏览器，Instagram 官方发布代码保留在 F19，公网界面不共用账号令牌。
- [F20 地区经营资料](./F20/README.md) 在「资料库 → 市场知识库」查看，每条保留资料日期和来源。宣传简报与演示报价使用同一版本的数据，市场资料不参与风险等级判定。
- [F21 确定性报价](./F21/README.md) 按演示资料日期计算，服务端根据原输入和规则重算后才接受确认。商品、成本和政策参数均为演示场景，报价单始终带演示标识。

公网服务可同时处理多个浏览器的请求。团队模块的稿件、线索与报价没有跨浏览器同步。每个浏览器可以接自己的 Gmail 邮箱。单次部署保留一个 WhatsApp 扫码桥接。

WhatsApp 扫码消息只向绑定该设备的浏览器显示；模拟来信只返回给发起者。Webhook 消息暂不在收件箱展示，待接入可验证的账号归属后再开放。询单和订单保存在浏览器本地，同一浏览器配置中的使用者共享这些记录，不会在不同设备间同步。

## 邮箱和知乎接入

| 渠道 | 使用方式 |
| --- | --- |
| Gmail | 在收件箱选 Gmail，点击「通过 Google 授权连接」。授权后可同步来信、创建草稿，并在确认后发送原邮件的回复。应用专用密码入口支持收件与草稿。 |
| QQ 邮箱 | 在 QQ 邮箱启用 IMAP，生成客户端授权码，再回到工作台连接。 |
| 其他／企业邮箱 | 支持常见邮箱自动识别 IMAP 主机，企业或自建邮箱可填服务商给的公网 IMAP 地址，端口为 993。 |
| WhatsApp | 在工作台生成二维码，用手机「已关联的设备」扫码。每个部署支持一个扫码连接，也可用「模拟买家来信」演示。 |
| 知乎 | 工作台支持参赛应用的知乎账号登录。看山问答与帖子搜索使用服务端的知乎开放平台能力。 |

公网已验证 Gmail 授权能跳转到 Google 登录页，知乎 OAuth 已配置。Gmail 使用模拟接口验证了收件、草稿和确认发送，真实投递需用已授权的测试邮箱验收。更多设置见 [邮箱接入与草稿](./F15/README.md)、[邮箱接入教程](./F15/mailbox-setup.md)、[English mailbox guide](./F15/mailbox-setup.en.md)、[知乎开放能力](./zhihu/README.md)。

## 本机启动

需要 **Python 3.12+**、**Node.js 22+**，以下命令从仓库的 `demo/` 目录执行。可从公开演示入口直接体验，开发时再启动本机服务。

```powershell
npm ci
npm --prefix F11 ci
python -m pip install -r F15/requirements.txt
python -X utf8 -m F10.serve --host 127.0.0.1 --port 8796 --build
```

打开 [本机工作台](http://127.0.0.1:8796/)。前端已有构建时可以省略 `--build`，修改前端后重新构建。完整体检需要可用的模型接口，可在 `demo/.env` 配置 DeepSeek，也可通过 `--model <name>` 连接本机 Ollama。

```dotenv
KANSHAN_MODEL_PROVIDER=deepseek
DEEPSEEK_API_KEY=your-deepseek-api-key
```

需要自行启用外部渠道时，在服务端配置对应变量。样例值只用于说明，实际凭证放在 Git 忽略的本地配置或服务器运行环境中。

| 能力 | 服务端变量 |
| --- | --- |
| Gmail OAuth | `GMAIL_OAUTH_CLIENT_ID`、`GMAIL_OAUTH_CLIENT_SECRET`、`GMAIL_OAUTH_REDIRECT_URI` |
| 知乎账号登录 | `ZHIHU_OAUTH_APP_ID`、`ZHIHU_OAUTH_APP_KEY`、`ZHIHU_OAUTH_REDIRECT_URI` |
| 知乎搜索与看山直答 | `ZHIHU_ACCESS_SECRET` |
| WhatsApp Business Webhook | `WHATSAPP_VERIFY_TOKEN`、`WHATSAPP_APP_SECRET` |

### 公网回调

| 平台 | 回调地址 |
| --- | --- |
| Gmail OAuth | `https://inquiry.hzzw1998.online/mail-api/gmail/oauth/callback` |
| 知乎 OAuth | `https://inquiry.hzzw1998.online/mail-api/zhihu/oauth/callback` |
| WhatsApp Business Webhook | `https://inquiry.hzzw1998.online/mail-api/whatsapp/webhook` |

在 [Google OAuth 客户端](https://console.cloud.google.com/auth/clients) 的「已获授权的重定向 URI」中登记 Gmail 回调。用 `8796` 本机联调时，登记 `http://127.0.0.1:8796/mail-api/gmail/oauth/callback` 并让本机配置与之匹配。Google 对回调的协议、域名、路径和末尾斜杠做精确匹配。 [Google Web OAuth 文档](https://developers.google.com/identity/protocols/oauth2/web-server)

公网由 Nginx 提供 HTTPS。当前服务器 Python 服务监听 `0.0.0.0:8791`；是否可从公网直连还取决于防火墙。建议维护时收窄为 `127.0.0.1:8791`，反向代理配置和上线检查见 [部署指南](./F10/README.md)。

## 验证与文档

| 命令 | 验证范围 |
| --- | --- |
| `npm test` | 清洗脱敏、结构化提取、多语言样本、风险判定、归并与订单状态。 |
| `npm --prefix F11 run build` | 构建前端，并生成健康接口使用的规则清单。 |
| `python -B -m unittest F10.test_serve F15.test_server` | 模拟 OAuth、邮箱收件与草稿、Gmail 确认发送、WhatsApp 扫码状态、Webhook 验签与同源校验。需先构建前端。 |
| `python -B -m unittest F10.test_team_tools` | 业务接口校验、报价重算、来源码归因，以及耗时请求期间其他使用者仍可提交。 |
| `python -B F19/gate.py`、`node F20/gate.js`、`python -B F21/gate.py` | 队友模块原有门禁，包括模拟发布、数据来源和确定性报价。 |

规则和知乎来源见 [风险规则](./F3/README.md)与 [证据目录](./F4/README.md)。模型验收可使用 [五语合成询盘](./F12/多语言询盘样本.md)和 [回归说明](./F12/README.md)。项目功能分工见 [PRD 进度](./PRD进度.md)。

原始来信与联系人信息用于界面核对。模型接收清洗脱敏后的询盘文本，知乎助手接收问题和必要的脱敏交易字段。回复通过语言、外链、具体报价和承诺等检查后才可复制或写入草稿。
