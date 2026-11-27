# dianxiaoli_lite · 店小力精简版

店小力是一个住在微信客服 / WhatsApp 里的 AI 店员，替老板接买家的问价、下单和外贸询盘。这里是从它里面抽出来的买家对话这一块，拆成了不依赖任何外部服务的独立包，给黑客松当底子用。

## 有什么

| 文件 | 干什么 |
|---|---|
| `engine.py` | 主流程 `reply(text)`：红线 → 外贸询盘 → 问价 / 下单 → （可选）模型 → 守门 → 退回规则 |
| `redline.py` | 三条红线：不报库存数、不说别人的价、不透露底价和供应链；`price_guard` 价格守门 |
| `factory.py` | 外贸询盘：FOB 阶梯价、MOQ、交期、打样、报价单（数字全由代码算） |
| `catalog.py` | 演示商品目录（虚构）+ 找货（货号 / 品名 / 英文别名 / 土话关键词） |
| `prompt.py` | 接模型时的系统提示词（同事口吻、一次一问、语言跟随） |

询盘里的数量、贸易术语、港口、意图复用仓库里的 `inquiry/parse.py`，语言检查复用 `inquiry/lang.py`。

## 设计原则

**规则先判，模型后说，守门最后查，挂了退回规则。** 涉及价格和下单的句子永远走规则，模型碰不到数字；模型只负责闲聊，写出来的每个 ¥ 价格都必须能在目录里找到（或是目录价 × 数量），对不上整条作废。英文问题被模型用中文回答，也作废。

## 怎么用

```python
from dianxiaoli_lite import reply

reply("拿60个保温壶什么价")
# {'text': 'A3保温壶500ml 60件 单价¥32，合计¥1920。要的话说「要60个」我给您记单。', 'action': None, 'source': 'rule'}

reply("We need 5,000 pcs of A3 thermos, FOB Ningbo, please send me a quote")
# source='factory'，action 里是结构化报价单：单价 / 阶梯 / 合计 / MOQ / 交期

# 接模型：传一个 llm(system_prompt, user_text) -> str 的函数
reply("你们店怎么样", llm=my_llm)
```

换成自己的商品：`reply(text, catalog=[{"sku": ..., "name": ..., "retail": ..., "trade": ..., "stock": ...}])`。

## 门禁

```
python tests/gate_dianxiaoli.py
```

23 个场景：红线 5、问价 / 下单 8、外贸询盘 4、模型守门 6。模型用假函数模拟，不联网。

## 没带过来的

多店、微信 / WhatsApp 接入、订单和到账台账、员工身份、老板端、认图，以及任何客户数据和密钥。
