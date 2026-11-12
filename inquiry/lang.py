# -*- coding: utf-8 -*-
"""
lang.py — 回复语言有没有跟上询盘。

英文询盘却出了中文草稿，是「语法正确、但发不出去」的低级错。这里用字母占比粗判，不调模型。
改自 Harrison 已有项目里的回复质检部分。只分「拉丁字母为主 / 不是」，分不出英语和西语。
"""
import re


def latin_heavy(text):
    """这段话是不是以拉丁字母为主：至少 8 个字母，且占全文三成以上。"""
    text = text or ""
    letters = len(re.findall(r"[A-Za-z]", text))
    return letters >= 8 and letters >= len(text) * 0.3


def language_mismatch(inbound_text, reply_text):
    """外文询盘却用中文回（回复里拉丁字母不到三成）→ True。回复为空不算。"""
    rt = reply_text or ""
    if not latin_heavy(inbound_text):
        return False
    letters = len(re.findall(r"[A-Za-z]", rt))
    return bool(rt) and letters < len(rt) * 0.3
