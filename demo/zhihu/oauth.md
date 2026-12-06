# 询岸 OAuth 接入

## 知乎账号

在 [S3 黑客松项目后台](https://www.zhihu.com/hackathon?activity_code=zhihu_hackathon_2026_p3) 创建或打开团队项目，查看该项目的 OAuth App ID 和 App Key。参赛项目使用赛事页面分配的凭证。通用开放平台的申请流程适用于其他应用。 [S3 技术指南](https://rcnmkynuc7as.feishu.cn/wiki/WrJswoU8EiFbkzkzSuWcl9iDnom) · [通用 OAuth 文档](https://developer.zhihu.com/docs?key=zhihu_oauth_integrated)

工作台提供固定回调路径 `/mail-api/zhihu/oauth/callback`。选择实际访问工作台的 HTTPS 地址并在项目后台登记完整回调地址，包括协议、主机、端口和路径。在运行服务的环境中配置下列变量。

```dotenv
ZHIHU_OAUTH_APP_ID=你的项目AppID
ZHIHU_OAUTH_APP_KEY=你的项目AppKey
ZHIHU_OAUTH_REDIRECT_URI=https://你的工作台域名/mail-api/zhihu/oauth/callback
```

Windows 本机可以将 App Key 存入当前用户的 Windows 凭据管理器，通用凭据名为 `InquiryDesk:ZhihuOAuth:<App ID>`。本机 Python 已安装 `pywin32` 时，工作台会读取此凭据。公网服务器使用运行服务的环境变量 `ZHIHU_OAUTH_APP_KEY`，它优先于 Windows 凭据。使用 `127.0.0.1` 预览公网配置时，页面会提示到登记回调的公网工作台登录。

通过一体化服务 `python -X utf8 -m F10.serve --build` 运行。首页标题下方显示「用知乎账号登录」，待配置时按钮置灰并提示所需配置。授权完成后显示知乎昵称，刷新页面仍可识别会话，退出可清除此工作台会话。工作台只读取用户标识和昵称，OAuth 令牌用于服务端获取用户信息。用户令牌和 App Key 留在后端。单进程服务重启后需要再次登录。

真实联调需要使用赛事项目凭证，并验证知乎将 `state` 原样传回。回调缺少或无法核验 `state` 时，工作台拒绝建立会话。公网反代的回调访问日志应省略 URL 查询参数，避免记录一次性授权码。

已有知乎搜索与直答仍使用 `ZHIHU_ACCESS_SECRET`。付费咨询须由用户在知乎答主的咨询页确认，只在拿到明确允许第三方发起咨询的接口和权限后才能接成站内动作。 [知乎开放平台](https://developer.zhihu.com/) · [知乎付费咨询说明](https://www.zhihu.com/consult/help)

## 邮箱授权

- **Gmail** 可使用 [Google OAuth](../F15/README.md#gmail-oauth) 读取邮件和创建草稿。应用专用密码可作为备用入口。
- **QQ 邮箱** 按腾讯公开的邮箱接入说明，启用 IMAP 并使用客户端授权码。QQ 账号的第三方登录可用于识别用户，邮件读取和草稿写入仍需要邮箱访问权限。 [腾讯 QQ 邮箱接入说明](https://hiflow.tencent.com/document/applications/qq-mail/)
