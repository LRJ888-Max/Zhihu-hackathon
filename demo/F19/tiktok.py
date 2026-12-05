"""F19 宣传获客 · TikTok：只做「复制文案 → 人工发布 → 登记链接」，不做接口发布。

为什么不接官方发布：TikTok 的内容发布接口（Content Posting API）要先在 TikTok for Developers
建应用、申请发布权限并通过审核；据官方文档，未通过审核的应用发出的内容只能自己可见（接入前需复核）。
我们没有通过审核的应用，所以这里不写任何发布调用，也绝不显示「已发布」。
"""
from __future__ import annotations

from . import content
from .content import CHANNEL_LABELS, ContentDraft

REASON = (
    "未接入 TikTok 官方发布：内容发布接口（Content Posting API）需要通过审核的开发者应用和发布权限；"
    "据 TikTok 官方文档，未审核应用发出的内容仅自己可见（接入前需复核）。"
    "现在只支持复制文案、自己在 TikTok 发布，再把链接贴回来登记。"
)


def status(env=None) -> dict:
    """TikTok 永远是未连接。env 参数只为和 instagram.status 保持同样的调用方式。"""
    return {
        "channel": "tiktok",
        "state": "not_connected",
        "route": "copy_then_record",
        "verified": False,
        "publish_permission": "无",
        "reason": REASON,
    }


def _wrong_channel(draft: ContentDraft) -> dict:
    return {"ok": False, "status": draft.status, "reason": f"这条稿件的渠道是「{CHANNEL_LABELS[draft.channel]}」，不是 TikTok"}


def prepare_copy(draft: ContentDraft) -> dict:
    """给出要复制的正文（必须先过事实守门）和人工发布步骤。"""
    if draft.channel != "tiktok":
        return _wrong_channel(draft)
    result = content.prepare_copy(draft)
    result["note"] = content.CHANNEL_LIMITS["tiktok"]["note"]
    return result


def publish(draft: ContentDraft, *args, **kwargs) -> dict:
    """永远拒绝：没有经过审核的 TikTok 发布接口。状态不变。"""
    draft.log("publish_refused", step="channel")
    return {"ok": False, "published": False, "status": draft.status, "step": "channel", "reason": REASON, "content_id": draft.id}


def record_external(draft: ContentDraft, url: str, *, note: str = "") -> dict:
    """登记自己在 TikTok 发的帖子链接（只收 tiktok.com）。状态是 recorded_external，不是 published。"""
    if draft.channel != "tiktok":
        return _wrong_channel(draft)
    return content.record_external(draft, url, note=note)
