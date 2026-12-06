"""F19 宣传获客：内容台 + 线索归因 + Instagram 官方发布（TikTok / 知乎只走复制和登记）。"""
from . import attribution, content, instagram, tiktok

_ZHIHU = {
    "channel": "zhihu",
    "state": "not_connected",
    "route": "copy_then_record",
    "verified": False,
    "publish_permission": "无",
    "reason": "知乎发布接口未接入（需要平台开放权限和凭证）。复制文案、自己在知乎发布，再把链接贴回来登记。",
}
_COPY_ONLY = {
    "channel": "copy_only",
    "state": "not_connected",
    "route": "copy_then_record",
    "verified": False,
    "publish_permission": "无",
    "reason": "只复制文案，不发布。",
}


def channel_status(channel: str, env=None) -> dict:
    """内容台上每个渠道的连接状态。只有 Instagram 可能是 connected。"""
    if channel == "instagram":
        return instagram.status(env)
    if channel == "tiktok":
        return tiktok.status(env)
    if channel == "zhihu":
        return dict(_ZHIHU)
    if channel == "copy_only":
        return dict(_COPY_ONLY)
    raise ValueError(f"不认识的渠道：{channel!r}")


__all__ = ["attribution", "content", "instagram", "tiktok", "channel_status"]
