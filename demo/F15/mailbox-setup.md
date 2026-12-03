# 询岸 · QQ 邮箱与 Gmail 接入教程

打开 [询岸工作台](https://119.28.180.150/)，在左侧「收件箱」选择邮箱。接入后可以选择来信做询盘体检，并把回复保存到原邮箱草稿箱。最终发送由你在邮箱网页或客户端完成。

| 邮箱入口 | 邮箱地址 | 在工作台填写的凭证 |
| --- | --- | --- |
| QQ 邮箱 | 完整的 `@qq.com` 地址 | QQ 邮箱生成的第三方客户端授权码 |
| Gmail | 完整的 `@gmail.com` 或 `@googlemail.com` 地址 | Google 生成的 16 位应用专用密码 |

这两个入口会自动配置 IMAP 服务器。网页用户填邮箱地址和对应凭证即可。

## 一、连接 QQ 邮箱

1. 用电脑打开 [QQ 邮箱网页版](https://mail.qq.com/)，登录要接入的邮箱。
2. 打开「设置」，在「常规 → 第三方服务」找到 **IMAP/SMTP 服务**。若页面将邮件协议放在「账户」页签，到该页签查找。
3. 服务未开启时，点击「开启服务」。已开启时，点击「生成授权码」。按 QQ 邮箱提示完成验证，复制生成的客户端授权码。[腾讯云 QQ 邮箱连接说明](https://cloud.tencent.com/document/product/1270/55456) · [授权码操作图示](https://consumer.huawei.com/cn/support/content/zh-cn16108643/)
4. 回到工作台，进入「收件箱 → QQ 邮箱」。填写生成授权码对应的邮箱地址，在「授权码」里粘贴它，点击「连接邮箱」。
5. 出现「已连接」后，确认邮箱地址和最近邮件是否正确。列表未更新时点击「刷新收件箱」。

## 二、连接个人 Gmail

1. 登录要接入的 [Google 账号](https://myaccount.google.com/)，在「安全性与登录」中开启 **两步验证**。[Google 两步验证指南](https://support.google.com/accounts/answer/185839?hl=zh-Hans)
2. 打开 [应用专用密码](https://myaccount.google.com/apppasswords)，核对右上角是目标账号。应用名称可填「询岸」。创建后复制生成的 16 位应用专用密码。[Google 应用专用密码说明](https://support.google.com/accounts/answer/185833?hl=zh-Hans)
3. 回到工作台，进入「收件箱 → Gmail」。填写完整地址，在「Google 应用专用密码」里粘贴上一步生成的凭证，点击「连接邮箱」。
4. 出现「已连接」后，确认最近邮件是否正确。列表未更新时点击「刷新收件箱」。

个人 Gmail 的 IMAP 已默认启用，自 2025 年 1 月起无需再找启用开关。工作台当前使用应用专用密码接入 Gmail。[Gmail 客户端同步说明](https://support.google.com/mail/answer/7126229?hl=zh-Hans)

## 三、验证收件和草稿

1. 从另一个邮箱发一封测试询盘到刚连上的邮箱，主题可用「样品报价测试」。正文可用「你好，我们想采购 800 个保温杯，请提供 FOB 报价。目的地是西班牙，付款方式为发货前电汇。」
2. 在工作台点「刷新收件箱」，选择这封邮件。工作台会载入正文并开始体检。
3. 核对生成的回复，点击「填入 QQ 邮箱草稿箱」或「填入 Gmail 草稿箱」。在收件箱中也可点击「写入邮箱草稿箱」。
4. 打开对应邮箱的「草稿箱」，确认收件人、主题和正文。只验证功能时，核对到这里即可。要发送时，在邮箱里手动点击「发送」。

## 四、常见问题

| 页面现象 | 怎么处理 |
| --- | --- |
| 邮箱认证失败 | 核对完整邮箱地址和凭证是否由同一个账号生成。QQ 邮箱检查 IMAP/SMTP 服务是否开启。Gmail 使用应用专用密码，修改过 Google 账号密码后重新生成。 |
| Gmail 找不到「应用专用密码」 | 确认已开两步验证。组织账号、仅使用安全密钥的账号或加入高级保护计划的账号可能没有该入口。测试时可换用支持应用专用密码的个人 Gmail，或把询盘手动粘贴到工作台。[Google 应用专用密码说明](https://support.google.com/accounts/answer/185833?hl=zh-Hans) |
| 暂时连不上邮箱 | IMAP 连接从运行工作台的机器发起。本机版检查这台电脑，公网版由维护人员检查服务器能否访问对应邮件服务的 TCP 993 端口。 |
| 本机邮箱服务没有正常响应 | 本机版检查工作台后端是否在运行。公网版请把报错和发生时间发给维护人员，凭证留在邮箱连接表单里。 |
| 已连接，但写入草稿箱不可用 | 如果提示未识别到可用的草稿箱，可以复制回复，到对应邮箱手动新建草稿。 |
| 草稿写入结果待确认 | 先打开原邮箱的草稿箱核对是否已经生成。确认没有草稿后再重试，避免重复。 |
| 页面记住了旧邮箱 | 在对应的邮箱标签点击「退出 / 换号」，再输入新账号。使用公共电脑时，结束后也用此按钮清除会话。 |

### 维护人员排查 IMAP 网络

QQ 邮箱使用 `imap.qq.com:993`，Gmail 使用 `imap.gmail.com:993`，两者均使用 TLS。以下命令只检查网络连通性，邮箱地址和凭证无需填入命令。

本机 Windows PowerShell

```powershell
Test-NetConnection imap.qq.com -Port 993
Test-NetConnection imap.gmail.com -Port 993
```

服务器 Ubuntu 终端

```bash
timeout 10 openssl s_client -brief -connect imap.qq.com:993 -servername imap.qq.com </dev/null
timeout 10 openssl s_client -brief -connect imap.gmail.com:993 -servername imap.gmail.com </dev/null
```

授权码和应用专用密码只粘贴在工作台的对应表单中，避免出现在群聊、截图和代码仓库里。凭证外泄或停止使用时，在邮箱提供方的授权管理页面撤销该凭证。
