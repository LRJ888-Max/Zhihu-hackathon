# 询岸 × 知乎

询岸是面向外贸业务员的询盘工作台：读取或粘贴买家来信，核对交易条件与风险、查看知乎参考内容、准备回复，并保存后续跟进记录。

[公网工作台](https://inquiry.hzzw1998.online/) · [项目使用与开发说明](./demo/README.md) · [PRD 写作技术交接](./docs/产品与技术交接_PRD参考.md) · [服务健康状态](https://inquiry.hzzw1998.online/health)

## 现在能做什么

- **业务概览**：查看跟进阶段数量、待办、近期询单和地区资料，点击阶段进入筛选列表。
- **询盘体检**：粘贴正文或选择邮件，提取字段，按规则列出风险、原文、知乎参考和多语言回复草稿。
- **询盘跟进**：集中查看询单、多轮消息、报价记录与订单进度；数据存于当前浏览器，不跨设备同步。
- **规则和政策资料**：从风险详情或地区速览打开侧边抽屉，浏览 42 条候选风险规则、知乎出处和分地区市场资料；资料带来源及日期，不是实时政策。
- **报价成交、宣传获客**：队友模块已接入工作台。报价商品、成本和参数是虚构演示数据，不能作为真实报价；宣传侧支持文案检查、复制、登记外部链接和来源码。
- **渠道**：Gmail OAuth 支持收件、草稿和确认后发送；QQ 及其他邮箱支持 IMAP 收件与草稿；知乎登录与搜索依赖已配置的服务端凭证。

WhatsApp 一次部署只支持一个扫码设备。扫码消息限绑定浏览器查看，模拟来信只返回请求者；Webhook 消息暂不在收件箱展示。多人使用、测试范围及其他限制见[交接文档](./docs/产品与技术交接_PRD参考.md)。

顶部可选择当前市场，右上角账号菜单可切换界面语言。跟进页的“待回复”表示最近消息已体检，实际是否回复仍需业务员核对；“已成交”依据人工登记订单，不代表系统已核实成交。

## 本机运行

需要 Python 3.12+、Node.js 22+。在 PowerShell 7 的仓库 `demo` 目录运行：

```powershell
npm ci
npm --prefix F11 ci
python -m pip install -r F15/requirements.txt
python -X utf8 -m F10.serve --host 127.0.0.1 --port 8796 --build
```

打开 `http://127.0.0.1:8796/`。已有前端构建时可省略 `--build`。模型和 OAuth 配置方式见 [demo/README.md](./demo/README.md)；密钥只放在服务器环境或忽略的本地配置中。

## 验证

在 `demo` 目录执行：

```powershell
npm test
npm --prefix F11 run build
python -m unittest F15.test_server F10.test_serve F10.test_team_tools
node F20/gate.js
```

自动测试使用模拟数据，不能替代真实 Gmail、知乎、WhatsApp 授权及实际邮件投递验收。部署与配置说明见 [F10/README.md](./demo/F10/README.md)。
