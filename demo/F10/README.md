# F10 本机验收

## DeepSeek 云端模型

按 [项目首页](../README.md) 安装依赖，在 demo 目录用 PowerShell 启动，再打开 [DeepSeek 工作台](http://127.0.0.1:8791/)。页面、邮箱和模型 API 由同一进程提供。已有 `DEEPSEEK_API_KEY` 进程环境变量时会直接使用，否则终端会提示隐藏输入。

```powershell
python -X utf8 -m F10.serve --deepseek --port 8791 --build
```

DeepSeek Flash 提取询盘字段并选择草稿措辞。发送给模型的是清洗后的文本或已核对的模板。提取失败时页面提示重试。 [DeepSeek Chat Completions 文档](https://api-docs.deepseek.com/api/create-chat-completion/)

已有构建时可省略 `--build`。若端口已有工作台运行，重复启动会提示现有地址。要换用另一个检出目录的构建，请先在旧进程的终端按 Ctrl+C，再从新目录启动。

## Ollama 本机模型

未指定 `--deepseek` 时可用 `--model` 配置 Ollama。使用 `--no-model` 启动可查看界面，体检需要可用的模型接口。[本机健康检查](http://127.0.0.1:8766/health)可查看已加载规则数和模型状态。

前端构建后可运行 `python -m unittest -v F10.test_serve F15.test_server` 验证路由、邮箱和会话。公网部署按本轮要求暂缓。
