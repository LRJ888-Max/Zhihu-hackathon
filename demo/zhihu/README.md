# 知乎开放平台接入

在 [知乎数据开放平台](https://developer.zhihu.com/) 的个人中心创建 Access Secret，将它设置为运行工作台的服务端环境变量 `ZHIHU_ACCESS_SECRET`，再启动或重启工作台。

本机 PowerShell 7 可在 `demo/` 目录使用隐式输入，只在当前终端传递凭证。

```powershell
$env:ZHIHU_ACCESS_SECRET = Read-Host '知乎 Access Secret' -MaskInput
try {
    python -X utf8 -m F10.serve --deepseek --port 8791
} finally {
    Remove-Item Env:ZHIHU_ACCESS_SECRET -ErrorAction SilentlyContinue
}
```

体检后展开命中的风险卡，点击「查找更多知乎依据」。后端通过 `POST /mail-api/zhihu/search` 接收规则编号，然后向知乎官方搜索接口发出预设关键词。超时、额度用尽或凭证不可用时，风险卡仍可显示本地证据。[知乎搜索 API](https://developer.zhihu.com/docs?key=zhihu_search)

体检后点右下角「问问看山」。点击「搜索相关知乎帖子」或输入「有什么参考的文章」会调用知乎搜索。通用找文章的问题默认按首条风险查找，指定主题时按主题查找。每次显示最多两条实际返回的帖子，标题可打开原帖，附作者和摘要。无结果、限流或凭证不可用时显示对应状态。

也可以让知乎直答解释交易条件或起草买家回复。点「放入草稿编辑」后可修改正文，再用工作台的「应用修改」检查并保存。

`POST /mail-api/zhihu/answer` 使用同一个服务端 `ZHIHU_ACCESS_SECRET`。搜索分支只向知乎提交检索词，链接取自搜索响应。问答和草稿分支调用 `zhida-fast-1p5`，提交的是脱敏问题、四个交易字段、风险提示和待核对项。追问还会携带上一轮问答片段。邮箱原文、联系人对象及邮件授权信息留在原流程。「看山」头像取自比赛页提供的素材包。 [知乎直答 API](https://developer.zhihu.com/docs?key=zhida) · [知乎黑客松](https://hackathon-s3.event.zhihu.com/)
