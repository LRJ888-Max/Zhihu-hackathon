# F8 专家连接

本版本上线 [F4 知乎证据链接](../F4/README.md)。用户从命中的风险卡直接打开知乎帖子或回答。

队长取得同意后，在 experts.js 的列表配置 name、url（知乎个人主页）、market、rules 和 consent（confirmedOn 与内部记录 reference）。marketEn 可用于英文界面。仅在相关规则命中且具备同意记录时显示，统一按主页去重。卡片显示专长、本次关联回答数量和知乎主页入口。公共页面仅展示昵称、专长、数量和链接。

F8 当前暂未上线。原 PRD 的验收条件包括三位答主的同意记录，`experts.js` 的名单为空。
