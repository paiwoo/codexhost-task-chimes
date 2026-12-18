# Task Chimes 0.5.1 · 任务提示音

有明确原生子智能体身份的任务不发声，入队与播放前都会检查。旧版宿主可能缺少身份信息，智能模式只能跳过已识别的子会话。可在插件本地数据目录单独启用保守过滤（native-visibility-v1.json，requireEvidence 为 true，ordinary 和 children 为本机核实的会话 ID 的 SHA256 摘要列表）。此时未核实的 Codex 会话和缺失明细的事件静默，可能漏报。该文件不随包分发。

严格一级为可选模式。粘贴本人确认的本机一级会话链接，每行一个并保存。未登记、会话树缺失或不完整、已知子孙会话的完成、失败、审批和问题均静默，可能漏报。0.49.0 不能独立证明所有原生子智能体身份，请勿将它们登记为根。旧智能设置不自动改变。按事件标识去重，重启不补响。使用任务宠物时建议选择仅状态。

Roots only is opt-in. Confirm local root links, one per line. Unknown, unlisted, child and incomplete-tree events are silent, including failures and requests. Host 0.49.0 cannot independently attest all native agents. Never register a child. Smart remains available.

# Task Chimes · 任务提示音

把 CodexHost 窗口最小化，去做点别的。任务完成、需要审批、等你回答或运行失败时，Windows 电脑或 Mac 会播放不同的提示音。可以和宠物伙伴一起用，也可以单独用。

## 安装与试听

1. 在运行 CodexHost 的 Windows 或 macOS 电脑上打开「插件」工作区，选择「导入」，选中 `task-chimes-0.5.1.zip`。无需解压。
2. 在「已安装」中找到「任务提示音」，确认已启用，点击「打开页面」。
3. 先把音量调低，点「任务完成」右边的播放键，再点一次可以停止试听。如果你从另一台电脑或手机打开设置，声音仍从运行 CodexHost 的主机播放。

需要支持 `ctx.activity.read()` 的 CodexHost 版本。Windows 10 和 11 使用系统自带的 Windows PowerShell 5.1 和 .NET `System.Media.SoundPlayer`，macOS 使用系统自带的 `/usr/bin/afplay`。其他主机系统暂不支持。插件不修改系统音量、通知开关或其他插件。请确保主机音频输出没有静音。

## 刚才是哪条会话响了？

打开「任务提示音」，顶部会显示最近一次成功播放的任务提醒。点「同批还有…」或「更早的提醒」可以展开最近 5 批记录。试听、播放失败、静音和被过滤的事件都不会写入这张卡片。没有记录时，卡片自动隐藏。

本机设置页在会话 ID 与主机摘要匹配时显示标题，找不到标题时只显示事件和时间等可用信息。支持窗口跳转的主机会显示「查看会话」，点击后在运行 CodexHost 的独立桌面窗口里打开。需要共享屏幕时，展开「其他设置」并打开「隐藏会话标题」。远程页面默认隐藏标题和跳转按钮。

## 声音风格

默认使用「清透」，音量 70%。戴耳机时可以试试「柔和」。切换风格时，所有使用内置声音的提醒一起切换。已关闭的提醒和自定义声音保持原样。切换风格不会自动播放，点每行的播放键即可试听。试听中收到任务提醒时，优先播放任务提醒。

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

## 自定义音效

展开「自定义声音」并导入单声道或双声道 PCM WAV，时长 0.05 到 3 秒，最大 4 MB，支持 8、16、24、32 位整数采样和 8 到 96 kHz 采样率。导入后可以先试听，再从事件名旁的菜单选择内置风格或「自定义」。右侧开关只管开关提醒，重新打开时沿用原来的音源。四类提醒共用一段自定义音频，替换会影响所有选用它的提醒。移除音频后，这些提醒改用当前风格。「恢复默认设置」会切回清透，保留已导入的音频。

## 数据与权限

插件只使用 CodexHost 的公开扩展接口。活动摘要可能包含会话名和项目信息，插件用通知类型、编号与会话 ID 做判断，在最近提醒中显示匹配的标题和智能体名称。可选的前端入口传递子会话 ID 和聚焦会话 ID，对话正文、提示词和命令输出均不读取。手工确认的一级链接会保存在偏好设置中。最近提醒和自动观察到的会话标识仅保存在插件内存里，重启插件后清空。偏好设置和导入的 PCM 音频保存在当前 Host 的插件数据目录。远程导入时，音频样本通过 CodexHost 传到主机。

插件自身不发起网络请求。后台按主机系统选择播放器，先在内存中按设定音量生成 PCM WAV。两个播放器都用 `node:child_process` 启动固定路径的程序。Windows 上，`backend/windows.mjs` 通过标准输入将 WAV 传给执行固定命令的 Windows PowerShell。macOS 上，`backend/macos.mjs` 每次在独立的私有临时目录写入 WAV，直接调用 `/usr/bin/afplay`，不经过 shell。正常结束、停止、失败或播放超时（7.5 秒）后，插件会清理该目录和文件。不会执行用户指定的命令，不传入原文件路径。停用时回收计时器与播放进程。

八段内置声音用 [Surge XT](https://surge-synth-team.org/surge-xt/faq/) 独立制作。音频样本随插件离线提供，无需安装合成器。

## English

Task Chimes supports CodexHost on Windows 10/11 and macOS only. Import `task-chimes-0.5.1.zip` from Plugins, check that the extension is enabled, open its page and preview a chime at low volume. Sounds play on the computer running CodexHost even if settings are opened from another device. Pet Companion is optional.

Clear is the default sound style at 70% volume. Try Soft for headphones. Each style has a different chime for each event. Changing styles preserves muted alerts and custom assignments. Import one 0.05–3 second integer PCM WAV up to 4 MB to add a source menu beside each event. Turning an alert off and on preserves its source. Removing the clip returns its events to the current style. On upgrade, legacy built-in tones use Clear.

The latest alert card shows up to five batches of successfully played notifications, including grouped events. Previews never overwrite it and actual alerts take priority. On local pages, matched chat titles can be hidden under Other settings. When supported, Open chat uses the standalone CodexHost window on the host. Remote pages hide titles and navigation. The card and its identifiers live only in backend memory.

Smart mode skips successful completions from known children. All events includes child threads. Completions plays successes only. Quiet hours follow the host clock. Manual previews still work when paused or in quiet hours.

The backend polls the bounded activity snapshot approximately every 650 ms. Very fast transitions, restarts, sleep and disconnections can skip events. It reads no conversation content, makes no outbound network requests and keeps automatically observed task identifiers in memory. Explicitly confirmed local links are stored with preferences. Preferences and imported PCM samples stay on the host. Both players use the same volume-adjusted PCM WAV. On Windows, a fixed PowerShell command reads it from standard input and calls .NET SoundPlayer. On macOS, the plugin writes it to a private temporary directory and runs `/usr/bin/afplay` directly without a shell. It removes the file and directory after playback, cancellation, failure or a 7.5-second playback timeout. Audio is not synchronized to the exact frame of a pet card.

## Build and test

Use Node.js 22.19+ and Python 3.10+. No package installation is required.

```sh
node --test tests/*.test.mjs
node scripts/icon.mjs
python scripts/package.py
```

The ZIP, icon and checksum are written to `dist/0.5.1/`. For optional interaction tests, run `node --test tests/page.dom.mjs` with `jsdom` available to Node. This independent community project uses the MIT license. The eight original sounds were made with [Surge XT](https://surge-synth-team.org/surge-xt/faq/). `backend/sounds.json` stores the mono 22050 Hz PCM16 samples as Base64. `tests/sounds.json` pins the SHA-256 of each master WAV, the PCM payload and the default 70% playback. The synthesizer is only needed for sound design.
