# -*- coding: utf-8 -*-
"""
dianxiaoli_lite —— 店小力的精简版：买家对话 + 三条红线 + 价格守门 + 外贸询盘报价。

从 Harrison 的店小力里抽出来、拆掉耦合后重写的独立包。
不含：多店、微信 / WhatsApp 接入、订单与到账台账、员工身份、老板端、任何客户数据和密钥。
只依赖标准库；模型是可选的，不接模型也能完整跑规则路径。

入口：engine.reply(text) → {"text", "action", "source"}
"""
from .engine import reply  # noqa: F401
