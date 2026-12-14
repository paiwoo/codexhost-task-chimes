# Task Chimes · 任务提示音

把 CodexHost 窗口最小化，去做点别的。任务完成、需要审批、等你回答或运行失败时，Windows 电脑会播放不同的提示音。可以和宠物伙伴一起用，也可以单独用。

## 安装与试听

1. 在运行 CodexHost 的 Windows 电脑上打开「插件」工作区，选择「导入」，选中 `task-chimes-0.2.0.zip`。无需解压。
2. 在「已安装」中找到「任务提示音」，确认已启用，点击「打开页面」。
3. 先把音量调低，点击「任务完成」旁边的「试听」。如果你从另一台电脑或手机打开设置，声音仍从运行 CodexHost 的 Windows 主机播放。

需要支持 `ctx.activity.read()` 的 CodexHost 版本。目标环境为 Windows 10 或 11，使用系统自带的 Windows PowerShell 5.1 和 .NET `System.Media.SoundPlayer`。插件不修改系统音量、通知开关或其他插件。请确保播放设备和应用混音器没有静音。

## 声音风格

默认使用「清透」，音量 70%。戴耳机时可以试试「柔和」。切换风格时，所有使用内置声音的提醒一起切换。已关闭的提醒和自定义声音保持原样。切换风格不会自动播放，点每行的「试听」即可听到对应的声音。

| 事件 | 听到的提示 |
| --- | --- |
| 任务完成 | 快速上行两声，第二声较轻 |
| 等待审批 | 间隔稍长的两声同音 |
| 等待回答 | 逐步上行的三声 |
| 运行失败 | 由高到低的两声 |

从 0.1.0 更新后，原有五种内置声音改用「清透」中各事件对应的音效，音量、勿扰时段、自定义选择和关闭状态会保留。

## 什么时候响

| 选项 | 行为 |
| --- | --- |
| 智能（默认） | 跳过已识别的子会话完成音。失败、审批和问题仍可提醒。会话树不可用时保留所有会话的提醒。 |
| 全部 | 包括子会话，按每种事件的设置播放。 |
| 仅完成 | 只播放成功完成音，包含子会话。 |
| 合并提醒 | 将同一批次的事件合为一声，依次优先提示失败、审批、问题和完成。 |
| 查看当前会话时跳过完成音 | 仅适用于独立桌面端和 CH Web 能识别的、处于前台的当前会话。 |
| 定时勿扰 | 按主机本地时间静音，可以跨午夜。结束后不补播。手动试听仍可用。 |

插件约每 650 毫秒检查一次共享后台的任务摘要。首次启动、主机重启或中断超过 30 秒后，已有通知视为历史。任务完成指一轮成功结束，不一定代表整个项目结束。短时间内连续开新轮次、电脑休眠或 Host 停止时，部分事件可能无法获取。队列超出 128 条或等待超过 15 秒会丢弃旧提醒。

宠物和声音读取同一个活动来源，各自决定是否提醒。两者可能有时间差。隐藏宠物或关闭卡片不会关闭声音。退出 Host 后台或停用插件会停止监听。

<img src="assets/task-chimes-light.png" width="560" alt="任务提示音的中文设置页"> <img src="assets/task-chimes-dark.png" width="236" alt="Task Chimes settings in dark mode">

## 自定义音效

展开「自定义声音」并导入单声道或双声道 PCM WAV，时长 0.05 到 3 秒，最大 4 MB，支持 8、16、24、32 位整数采样和 8 到 96 kHz 采样率。导入后，每行的开关会变为下拉菜单。选择当前风格、自定义或关闭即可。四类提醒共用一段自定义音频，替换会影响所有选用它的提醒。移除音频后，这些提醒改用当前风格。「恢复默认设置」会切回清透，保留已导入的音频。

## 数据与权限

插件只使用 CodexHost 的公开扩展接口。活动摘要可能包含会话名和项目信息，插件只用通知类型、编号与会话 ID 做判断。可选的前端入口传递子会话 ID 和聚焦会话 ID，对话正文、提示词和命令输出均不读取。会话标识仅保存在内存里。偏好设置和导入的 PCM 音频保存在当前 Host 的插件数据目录。远程导入时，音频样本通过 CodexHost 传到主机。

插件自身不发起网络请求。`backend/windows.mjs` 使用 `node:child_process` 启动固定路径的 Windows PowerShell，播放命令为固定文本。后台在内存中把音频样本封装成 WAV，经标准输入传给播放器。不会执行用户指定的命令，不传入原文件路径。停用时回收计时器与播放进程。

八段内置声音用 [Surge XT](https://surge-synth-team.org/surge-xt/faq/) 独立制作。音频样本随插件离线提供，无需安装合成器。

## English

Task Chimes is a Windows host extension for CodexHost. Import the ZIP from Plugins, check that the extension is enabled, open its page and preview a chime at low volume. Sounds play on the Windows host even if settings are opened from another device. Pet Companion is optional.

Clear is the default sound style at 70% volume. Try Soft for headphones. Each style has a different chime for each event. Changing styles preserves muted alerts and custom assignments. Import one 0.05–3 second integer PCM WAV up to 4 MB to replace the event switches with menus for the current style, Custom or Off. Removing the clip returns its events to the current style. On upgrade, legacy built-in tones use Clear.

Smart mode skips successful completions from known children. All events includes child threads. Completions plays successes only. Quiet hours follow the host clock. Manual previews still work when paused or in quiet hours.

The backend polls the bounded activity snapshot approximately every 650 ms. Very fast transitions, restarts, sleep and disconnections can skip events. It reads no conversation content, makes no outbound network requests and keeps task identifiers in memory only. Preferences and imported PCM samples stay on the host. A fixed Windows PowerShell command reads generated WAV bytes from standard input and calls .NET SoundPlayer. Audio is not synchronized to the exact frame of a pet card.

## Build and test

Use Node.js 22.19+ and Python 3.10+. No package installation is required.

```sh
node --test tests/*.test.mjs
node scripts/icon.mjs
python scripts/package.py
```

The ZIP, images and checksum are written to `dist/`. This independent community project uses the MIT license. The eight original sounds were made with [Surge XT](https://surge-synth-team.org/surge-xt/faq/). `backend/sounds.json` stores the mono 22050 Hz PCM16 samples as Base64. `tests/sounds.json` pins the SHA-256 of each master WAV, the PCM payload and the default 70% playback. The synthesizer is only needed for sound design.
