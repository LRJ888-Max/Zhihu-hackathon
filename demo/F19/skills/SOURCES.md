# 内容技能来源与版本锁定

这 5 个技能是给外部大模型用的写作提示（纯 Markdown，没有可执行代码）。上游是 MIT 许可的开源仓库，**没有原样搬运**：只借结构骨架，正文按「中国出口企业面向海外采购商宣传」的场景重写，并加入询岸的内容红线（不写价格、库存数量、保证类说法；带数字的事实只用 F20 资料并注明来源和日期；不自动发送；归不上就是未归因）。

| 本地技能 | 上游仓库 | 上游文件 | 锁定 commit | 许可 | 借了什么 | 主要改动 |
|---|---|---|---|---|---|---|
| export-brand-voice-extractor | replynodes/awesome-social-media-skills | skills/content-strategy/brand-voice-extractor.md | 0c55ace | MIT | 输入-做法-输出-验收结构 | 输入换成出口企业官网、目录和已授权询盘；验收改成能过 F19 守门 |
| export-content-calendar-planner | replynodes/awesome-social-media-skills | skills/content-strategy/content-calendar-planner.md | 0c55ace | MIT | 排期逻辑、内容支柱配比 | 支柱换成产品工艺 / 市场知识 / 工厂交付 / 答疑案例；加入 F20 资料日期和渠道连接状态 |
| export-carousel-designer | replynodes/awesome-social-media-skills | skills/images/carousel-content-designer.md | 0c55ace | MIT | 首尾页职责、一页一个点 | 引流页换成可归因的来源码；市场知识页必须带来源和日期 |
| export-multi-platform-adapter | replynodes/awesome-social-media-skills | skills/repurposing/multi-platform-content-adapter.md | 0c55ace | MIT | 一源多版、平台差异表 | 平台换成 Instagram / TikTok / 知乎想法 / 仅复制；长度规则与 `content.CHANNEL_LIMITS` 一致 |
| export-weekly-performance-review | replynodes/awesome-social-media-skills | skills/analytics/weekly-content-review-agent.md | 0c55ace | MIT | 周复盘结构 | 指标换成「内容 → 线索 → 报价 → 订单」；去掉按时间窗口推测来源，只认来源码和人工登记 |

## 说明

- 本地化经过两步：先在队员自有项目「店小力」里做过一版中文本地化（2026-09-02，当时的审查记录：上游目标文件里没有发现提示词注入类文本，上游仓库里唯一的脚本是索引生成器，没有引入）；这里在那一版基础上按询岸场景再次重写。
- 锁定 commit 是上游仓库的 7 位短哈希，取自上一版的来源记录。
- 上游为 MIT 许可。这里的文字是重写后的版本，只沿用了结构；如需随附上游许可全文，请从上游仓库根目录的 LICENSE 复制（本目录未附）。
- 升级上游时必须重新走「拉取 → 审查 → 本地化 → 过 F19 门禁」，不自动更新。
