# 参与维护 · Contributing

欢迎在 [Issues](https://github.com/paiwoo/codexhost-task-chimes/issues) 反馈问题。请先搜索已有讨论，写明操作系统、CodexHost 和插件版本、使用入口、操作步骤、预期和实际表现。声音问题请说明主机、任务类型、事件开关以及手动试听是否正常。请用示例名称替代真实会话，不要贴凭据、对话正文或整个配置目录。

## 运行检查

使用 Node.js 22.19+ 和 Python 3.10+。运行 `node --test tests/*.test.mjs` 和 `python scripts/package.py`。有 jsdom 时再运行 `node --test tests/page.dom.mjs`。测试请使用模拟播放器，覆盖重复通知、层级缺失、跨夜勿扰及保存失败。

修改设置页后，核对中英文、键盘操作、窄屏和升级前的偏好。涉及公开展示的改动请提供无私人信息的界面截图。安装 ZIP 和源码请分开核验，正式 Release 仅附一个安装 ZIP、对应校验值、图标和清单内同名截图。

## Reporting a bug

Include the operating system, CodexHost and extension versions, steps, expected outcome and actual outcome. Remove private content and identifiers. Use synthetic data in tests. Check both languages, keyboard navigation, narrow layouts and settings migration. Use a fake player. Run node --test tests/*.test.mjs and python scripts/package.py.
