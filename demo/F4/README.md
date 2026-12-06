# F4 知乎证据绑定

`answers.json` 包含 38 条知乎回答和 1 篇专栏案例，覆盖付款、信用证、港口运输、常见骗局、认证及买家身份。每条记录含原链接、作者、日期、核验状态和关联规则。加载时校验知乎域名、内容类型、来源唯一性和规则绑定。

展开「风险清单」中的命中项，点击「查看知乎原回答」或「查看知乎原帖」可在新标签页打开出处。「更多出处」显示补充来源。专栏案例仅展示标题、作者与原帖链接。知乎可能要求登录或完成安全验证。

新增 8 条证据在库内保存了和原回答逐字核对的中文短摘录，公开展示授权待确认。风险卡展示摘要，点击「查看官方说明」可打开对应的监管机构或支付渠道说明。

点击「查找更多知乎依据」会从知乎搜索获取当前可检索的回答和文章。风险卡去重后展示前两条补充出处，每条摘要最多四行。点击标题可查看原文。风险卡沿用本地规则分级，搜索失败或没有新出处时仍可查看本地证据。[知乎凭证配置](../zhihu/README.md)

工作台只向后端发送规则编号。后端用预设的公开风险关键词调用知乎搜索。

| 规则 | 关联出处 |
| --- | --- |
| PAY-01 · 首单长账期 | 核对合作历史和信用情况。[外贸一族的回答](https://www.zhihu.com/en/answer/1351715889) |
| PAY-02 · 凭付款截图催发货 | 向银行核实实际到账。[wangye 的回答](https://www.zhihu.com/en/answer/58562569) |
| SCAM-02 · 更换已确认的收款账户 | 通过已知联系方式复核账户变更。专栏内容来自知乎收录，直开可能出现安全验证。[外贸啊寻的专栏](https://www.zhihu.com/en/article/458456519) |

从 `demo/` 运行 `npm test`，检查规则命中、主出处、补充出处及证据绑定。要在比赛验收表登记答主追问入口，请参阅 [F8 专家连接](../F8/README.md)。

涉及 CIF、DDP 或 CE 的判断还交叉查阅了术语和制造商资料。规则用于提示核实具体贸易约定、产品和目标市场。 [ICC Incoterms 2020 核对清单](https://library.iccwbo.org/content/clp/Others/incoterms_2020_checklist_2024-update.pdf) · [欧盟委员会 CE 制造商说明](https://single-market-economy.ec.europa.eu/single-market/goods/ce-marking/manufacturers_en)

ISO 9001 与在途改港的规则分别参阅了 ISO 的质量管理体系说明及承运人的改港流程。具体操作仍需核实产品要求和实际承运人。 [ISO 9001 说明](https://www.iso.org/insights/iso-9001-explained) · [马士基提单签发后的改港说明](https://www.maersk.com/support/faqs/destination-change-after-bill-of-lading)

转售后结算、邮件付款变更和检验报告核对规则还交叉参阅了官方说明。 [美国国际贸易署贸易融资指南](https://www.trade.gov/report/trade-finance-guide) · [IC3 商务邮件风险公告](https://www.ic3.gov/PSA/2023/psa230324) · [市场监管总局检验检测机构监督管理办法](https://www.samr.gov.cn/zw/zfxxgk/fdzdgknr/fgs/art/2025/art_bff8f35d8f114acca7643bddd77e9505.html)
