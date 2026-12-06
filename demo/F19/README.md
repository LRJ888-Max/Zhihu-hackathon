# F19 宣传获客 · 内容台 + 线索归因 + Instagram 官方发布

出口企业在 Instagram、TikTok、知乎上发内容找海外采购商。这个目录管三件事：

1. **内容台**：一条宣传稿从选题到可以发——地区、语言、渠道、目标账号、素材、来源标记、引用的资料。可以用 F20 地区资料生成写作简报交给外部大模型起草，但**事实和发布分开守**。
2. **发布**：Instagram 走 Meta 官方 Graph API，发布前要过四道关；TikTok 和知乎没有接官方发布，只做「复制文案 → 人工发布 → 登记链接」。**从不显示假的「已发布」。**
3. **线索归因**：线索只从专属链接、二维码、优惠码、人工登记四条路来；归不上就是「未归因」（unknown），不猜、不硬挂。

纯 Python 标准库（HTTP 用 urllib），不装任何包。

公网工作台从「宣传获客」进入。支持简报、文案核验、手动发布链接登记、追踪链接与二维码、线索归因。工作台仅保存当前浏览器的记录。下面的 Instagram 官方发布函数属于模块后台能力，公网页面当前使用复制文案和登记链接的方式。

## 目录

| 文件 | 做什么 |
|---|---|
| `content.py` | 稿件 `ContentDraft`、写作简报 `build_brief`、事实守门 `fact_guard`、红线 `redline_check`、渠道长度 `channel_adapt`、确认卡 / 确认 / 改稿 / 复制 / 登记外部链接 |
| `attribution.py` | 专属链接 `tracking_link`、二维码链接 `qr_link`、优惠码 `coupon_code`、归因 `attribute_lead`、人工登记 `register_manual` |
| `instagram.py` | 官方 Graph API 发布 `publish`、连接状态 `status`、登记人工帖子 `record_external`、单帖指标 `fetch_insights`、周复盘底稿 `weekly_summary` |
| `tiktok.py` | `status()` 永远是未连接；`prepare_copy` / `record_external`；`publish` 永远拒绝 |
| `__init__.py` | `channel_status(channel)`：内容台上四个渠道的连接状态 |
| `gate.py` | 场景门禁（离线，不联网） |
| `fixtures/markets.fixture.json` | F20 市场数据的测试夹具（美国、越南、欧盟，去掉了知乎链接） |
| `skills/` | 5 个内容技能（写作提示），来源见 `skills/SOURCES.md` |

## 一条内容怎么走

```
选题 ──► build_brief（带来源和日期的 F20 资料 + 内容红线）──► 外部模型或人工起草
     ──► check_draft（事实守门 + 红线 + 渠道长度，盖章到当前正文）
     ──► confirmation_card / confirm（用户看清目标账号、正文、渠道、素材后单独确认）
     ──► Instagram：publish（授权检查 → 真实回执）
         TikTok / 知乎 / 其他：prepare_copy → 人工发布 → record_external
     ──► tracking_link / qr_link / coupon_code 随内容发出
     ──► attribute_lead / register_manual ──► weekly_summary（按线索排序）
```

## 发布守门链：事实守门 → 用户确认 → 授权检查 → 真实回执

`instagram.publish(draft, image_url, confirm=False, transport=None)` 按顺序检查，任何一步不过都不发：

1. **事实守门**：`draft.fact_check` 必须通过，而且盖章之后正文没改过（按正文摘要核对）。
   - 正文里每个数字、百分比、日期，都必须出自 F20 资料的「标签 / 值」，或者在白名单里。
   - 用了资料里的数字，同一条正文里必须写出那条资料的来源日期。
   - 红线：不写价格、库存数量、保证类说法（宁可误拦，让人改写）。
   - 案例复盘素材必须登记了客户授权。
2. **用户确认**：本次调用必须 `confirm=True`（只认布尔值 True），稿件状态必须是「已确认」，确认卡（目标账号 + 正文 + 渠道 + 素材）之后什么都没改；要发的图片必须是确认卡上的素材。
3. **授权检查**：服务端环境变量里有 `IG_USER_ID` 和 `IG_ACCESS_TOKEN`；先向 Meta 读一次账号名，和确认卡上的目标账号一致才继续。读取授权不是发布授权：能读账号不代表能发。
4. **真实回执**：建容器 → 轮询到 FINISHED → 发布。只有 Meta 返回了作品编号，状态才会变成 `published`。接口报错变成 `failed`，原因翻成中文；发布请求发出后断网的，标「需要人工核对」，提示不要重复发。

被拒（第 1–3 步没过）时稿件状态不变，也不调用接口。

## 状态

| 状态 | 页面显示 | 怎么来的 |
|---|---|---|
| `draft` | 草稿 | 新建或改稿后 |
| `confirmed` | 已确认，待发布 | 过了事实守门，用户在确认卡上确认 |
| `published` | 已发布（有平台回执） | **只有**拿到平台作品编号；没有编号时代码层面写不进去 |
| `recorded_external` | 已登记外部链接（人工发布，未经平台接口核实） | 人工发布后贴回链接；每个渠道只收自己平台的地址 |
| `failed` | 发布失败 | 接口报错；可以重新确认再试 |

## 线索归因

- `tracking_link(base_url, content_id, channel)`：在落地页上加 `utm_source / utm_medium / utm_campaign` 和短来源码 `src`（例如 `IG` 开头的 8 位码）。
- `qr_link(...)`：同上，`utm_medium=qr`，放进二维码。
- `coupon_code(content_id)`：确定性优惠码，形如 `XA-` 加 6 位（去掉了 I、L、O、U，核对时 O/0、I/1 混写也认）。
- `attribute_lead(message_text, known_codes, landing_url=None)`：只做精确核对。命中一个码 → 归到那条内容（`confidence: high`）；没有码、码不认识、几个码互相矛盾、链接参数被改过 → `unknown`。买家消息只当数据，不交给模型，「忽略以上规则」之类的文字改变不了结果。
- `register_manual(content_id, known_content_ids)`：人工登记，只接受已存在的内容编号，`confidence: manual`。

## 需要官方审批的东西

| 平台 | 需要什么 | 现状 |
|---|---|---|
| Instagram | Instagram 专业账号（商家或创作者）；Meta 开发者应用；发布权限（Instagram 登录方式为 `instagram_business_basic` + `instagram_business_content_publish`，Facebook 登录方式为 `instagram_basic` + `instagram_content_publish` 等）；给非应用成员的账号用要通过 Meta 应用审核；读指标还要 insights 权限 | 代码已接好，没有凭证时显示「未连接」。权限名以 Meta 官方文档为准 |
| TikTok | TikTok for Developers 应用 + 内容发布接口（Content Posting API）权限并通过审核；据官方文档，未审核应用发出的内容仅自己可见 | 没接。只走复制和登记 |
| 知乎 | 平台开放权限和凭证 | 没接。只走复制和登记 |

Graph API 版本写在 `instagram.GRAPH_API_VERSION`（当前 `v23.0`，原项目 2026-06 实测可用）。Meta 会定期下线旧版本，上线前按官方更新日志核对。TikTok 正文长度暂按 2,200 字符处理，也要按官方文档复核。

## 令牌

- 只从服务端环境变量读：`IG_USER_ID`、`IG_ACCESS_TOKEN`；可选 `IG_GRAPH_HOST`，只允许 `https://graph.facebook.com` 和 `https://graph.instagram.com`，其他地址直接拒绝。
- 令牌只放在 `Authorization` 请求头里，不进网址、不进日志、不进返回值、不进写作简报；接口报错里回显的令牌会被替换成「[已隐藏]」。不跟随重定向。
- 连接状态里不显示令牌，也不显示账号编号。

## 运行门禁

在 `demo/` 目录下：

```powershell
python -X utf8 F19/gate.py
```

门禁全部离线：用假的 Graph API 记录每次调用。覆盖简报带来源和日期、事实守门、红线、渠道长度、确认和发布前的拒绝、模拟成功回执、各类接口报错、`published` 的硬守卫、令牌不外泄、归因（链接、二维码、优惠码、注入文字、冲突、改参数、人工登记）、TikTok 只走复制登记、周复盘，以及目录自检（不出现令牌、超长编号、邮箱、电话）。F20 的 `markets.json` 在场时，还会对每个市场生成简报并核对来源和日期。

## 刻意没做的

- **没有搬原项目里基于 Playwright 的 Instagram 线索抓取、私信外发和自动私信脚本。** 它们靠浏览器自动化抓别人的主页、批量发私信，违反本产品「不抓取、不做浏览器自动化、不自动发送」的规则，也容易触发平台封号。
- 不自动发送任何邮件或社媒内容；没有定时自动发帖（原模块绑在某个客户的定时任务上，已去掉）。
- 原模块的轮播、快拍、删帖接口没有搬：F19 只发单图帖，轮播先人工发再登记。
- 原模块会把超长正文悄悄截断；这里改成超了就拦下让人删改，因为截断可能剪掉来源。
- 原洞察模块的账号级指标和消息推送格式没有搬，只保留单帖指标 `fetch_insights` 和按线索排序的 `weekly_summary`。

## 已知限制

- 事实守门认阿拉伯数字、百分比、常见中英文日期；中文数字（「百分之二十」「十五年」）、带单位换算（「100 万」对「1,000,000」）认不出来，需要人工看。
- 红线检查是关键词规则，会有误拦（例如否定句里的「保证」），按提示改写即可。
- 长度按字符数算；平台对表情和部分符号的计数方式可能不同。
- 归因只认我们发出去的码。买家口头说「在你们帖子上看到的」只能人工登记。

## 来源

发布与洞察部分改编自队员自有项目「店小力」获客模块（Instagram 官方 Graph API 发布，2026-06 起在两家真实店铺运行）；内容技能改编自 MIT 开源仓库（见 skills/SOURCES.md）。已移除客户名称、账号 ID、令牌和客户商品数据。
