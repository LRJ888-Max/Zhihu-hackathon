# 看山出海参谋

工作台用于核对外贸询盘的交易条件、查看风险依据和准备多语言回复草稿。可以直接粘贴邮件，也可以用团队测试 QQ 邮箱选信并将确认后的回复写入草稿箱。

## 本机运行

准备 Node.js 22 或更新版本和 Python 3.12。在 `demo` 目录用 PowerShell 运行下面的命令。

```powershell
npm --prefix F11 ci
python -m pip install -r F15/requirements.txt
python -X utf8 -m F10.serve --deepseek --port 8791 --build
```

服务启动时可在终端隐藏输入 DeepSeek API 密钥，也可在当前进程中设置 `DEEPSEEK_API_KEY`。打开 [本机工作台](http://127.0.0.1:8791/)。连接 QQ 时在页面填写客户端授权码。

展开「浏览示例询盘」可加载 30 封多语言合成样本。用 RFQ-01 和 RFQ-02 可对比仅变更付款条件时的风险结果。

## 验证

```powershell
npm test
python -m unittest -v F10.test_serve F15.test_server
```

Python 路由测试读取前端构建，请先执行 `npm --prefix F11 run build`。模型实跑方法见 [F12 场景测试](./F12/README.md)，功能状态及待验收项见 [PRD 进度](./PRD进度.md)。
