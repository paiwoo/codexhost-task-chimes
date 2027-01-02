# Task Chimes · 任务提示音

把 CodexHost 最小化去做别的事。听见向上的两声，任务完成了。听见向下的两声，有任务失败了。等审批、等回答也各有一种声音。

[English](#english) · [下载](https://github.com/paiwoo/codexhost-task-chimes/releases/latest) · [更新记录](CHANGELOG.md) · [反馈问题](https://github.com/paiwoo/codexhost-task-chimes/issues)

![任务提示音设置，只提醒主会话](assets/task-chimes-main.png)

## 两种常用设置

- **不想被子任务打断**　点「只提醒主会话」。如果已显示这个状态，就不用再操作。新开的主会话会自动判断，无需逐条登记。
- **只关心子任务有没有失败**　打开「CodexHost 子任务」，展开这一行，只勾「运行失败」。在「什么时候响」里也要打开失败音。

[查看单独设置的例子](assets/task-chimes-events.png) · [同一批任务只响一声](assets/task-chimes-batch.png) · [窄屏设置](assets/task-chimes-mobile.png)

## 安装与试听

1. 在运行 CodexHost 的 Windows 或 macOS 电脑上打开插件中心，搜索「任务提示音」并安装。也可以从 GitHub Releases 下载插件 ZIP，在插件中心选「导入」，无需解压。
2. 在「已安装」中找到「任务提示音」，确认已启用，点击「打开页面」。
3. 先把音量调低，点「任务完成」右边的播放键，再点一次可以停止试听。如果你从另一台电脑或手机打开设置，声音仍从运行 CodexHost 的主机播放。

需要支持 `ctx.activity.read()` 的 CodexHost 版本。Windows 10 和 11 使用系统自带的 Windows PowerShell 5.1 和 .NET `System.Media.SoundPlayer`，macOS 使用系统自带的 `/usr/bin/afplay`。其他主机系统暂不支持。插件不修改系统音量、通知开关或其他插件。请确保主机音频输出没有静音。

## 刚才是哪条会话响了？

打开「任务提示音」，顶部会显示最近一次成功播放的任务提醒。点「同批还有…」或「更早的提醒」可以展开最近 5 批记录。试听、播放失败、静音和被过滤的事件都不会写入这张卡片。没有记录时，卡片自动隐藏。

本机设置页在会话 ID 与主机摘要匹配时显示标题，找不到标题时只显示事件和时间等可用信息。支持窗口跳转的主机会显示「查看会话」，点击后在运行 CodexHost 的独立桌面窗口里打开。需要共享屏幕时，展开「其他设置」并打开「隐藏会话标题」。远程页面默认隐藏标题和跳转按钮。

## 接收另一台电脑的提醒

在接收提醒的电脑上使用 CodexHost 0.72.0 或更高版本。打开本机 Web 管理页，编辑已验证的远程设备，打开「通知本机插件」并保存。每台设备默认关闭，按需逐台开启。

本版声明了 `notifications:subscribe` 权限。接收端 CodexHost 0.50.0 至 0.71.0 只支持本机提醒。更早的宿主无法安装本版，请保留 Task Chimes 0.6.1 或先升级宿主。

授权后，远程任务完成、运行失败、等待审批或等待回答时，本机可以播放提示音。远程和本机提醒共用音量、勿扰时段和合并设置。启用指定列表时，远程提醒全部静音。其他情况下，声音总开关和对应事件必须开启，且至少一个已开启的任务组允许该事件。

远程通知没有会话层级或已读状态。「只提醒主会话」只筛选本机层级，获准的远程子任务也可能响。最近提醒只显示「远程任务」和事件类型。在支持跳转的本机页面上，点「查看会话」优先打开对应房间，否则打开远程会话。插件只在内存中保留去重和跳转需要的标识，不读取远端会话正文或标题。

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
| 提醒哪些任务 | 主会话、CodexHost 子任务、原生子智能体分别开关。关闭某类时，该类的失败、审批和问题也不响。关闭再打开会保留事件选择。 |
| 什么时候响 | 全局关闭的事件对所有任务静音。每一类可再单独取消不需要的事件。 |
| 更多筛选 | 归属不明的任务可自行选择，开启后可能听到未标注的子任务。也可将主会话限制为指定列表，每行一个本机主会话链接。 |
| 合并提醒 | 将同一批次的事件合为一声，依次优先提示失败、审批、问题和完成。 |
| 查看当前会话时跳过完成音 | 仅适用于独立桌面端和 CH Web 能识别的、处于前台的当前会话。 |
| 定时勿扰 | 按主机本地时间静音，可以跨午夜。结束后不补播。手动试听仍可用。 |

新安装默认只提醒本机主会话。另行授权的远程提醒按上面的规则处理。旧版启用本机保护的智能设置按主会话迁移。未启用保护的旧智能设置保留已知子任务失败、审批和提问，以及归属不明的提醒。旧「仅完成」关闭其他三类事件，旧「全部」保留原来的子任务范围，旧「严格一级」保留指定列表。旧模式均不自动开启原生子智能体。快捷按钮取消列表限制但保留链接和各类事件选择。回退旧版前请备份配置，旧版不能理解分组选择。

宿主明确标注的原生子智能体优先归入该类。CodexHost 委派关系用于识别子任务及其下级。新 Codex 会话需有完整会话树和原生读取状态记录，已读和未读都可作为证据。插件只在有新事件且需要区分主会话和未知时临时订阅后台 watchUnread，最多等 5 秒。没有状态不能证明是子智能体，归为未知。其他已识别的引擎依据完整委派树判断，宿主未披露的内部关系仍可能导致误判。0.50.0 活动摘要缺少可靠原生子智能体标记，单独开启该项可能没有声音。树不全、摘要缺失或状态超时可能漏报。设置页的提醒诊断会区分已收到、已过滤、已排队和播放器返回结果，但播放器返回成功不能证明实际听见。已核实的本机普通名单继续可用。原有 native-visibility-v1.json 排除名单始终静音，文件不随包分发。

插件约每 650 毫秒检查一次共享后台的本机任务摘要。首次启动、主机重启或中断超过 30 秒后，已有通知视为历史。任务完成指一轮成功结束，不一定代表整个项目结束。短时间内连续开新轮次、电脑休眠或 Host 停止时，部分事件可能无法获取。待确认事件最多等待 5 秒，普通播放队列最多保留 128 条且单条等待超过 15 秒会丢弃。

宠物和声音读取同一个活动来源，各自决定是否提醒。两者可能有时间差。隐藏宠物或关闭卡片不会关闭声音。退出 Host 后台或停用插件会停止监听。

## 自定义音效

展开「自定义声音」并导入单声道或双声道 PCM WAV，时长 0.05 到 3 秒，最大 4 MB，支持 8、16、24、32 位整数采样和 8 到 96 kHz 采样率。导入后可以先试听，再从事件名旁的菜单选择内置风格或「自定义」。右侧开关只管开关提醒，重新打开时沿用原来的音源。四类提醒共用一段自定义音频，替换会影响所有选用它的提醒。移除音频后，这些提醒改用当前风格。「恢复默认设置」会切回清透，保留已导入的音频。

## 数据与权限

插件只使用 CodexHost 的公开扩展接口。活动摘要可能包含会话名和项目信息，插件用通知类型、编号与会话 ID 做判断，在最近提醒中显示匹配的标题和智能体名称。可选的前端入口传递子会话 ID 和聚焦会话 ID，对话正文、提示词和命令输出均不读取。手工确认的一级链接会保存在偏好设置中。最近提醒和自动观察到的会话标识仅保存在插件内存里，重启插件后清空。偏好设置和导入的 PCM 音频保存在当前 Host 的插件数据目录。远程导入时，音频样本通过 CodexHost 传到主机。

插件自身不发起网络请求。后台按主机系统选择播放器，先在内存中按设定音量生成 PCM WAV。两个播放器都用 `node:child_process` 启动固定路径的程序。Windows 上，`backend/windows.mjs` 通过标准输入将 WAV 传给执行固定命令的 Windows PowerShell。macOS 上，`backend/macos.mjs` 每次在独立的私有临时目录写入 WAV，直接调用 `/usr/bin/afplay`，不经过 shell。正常结束、停止、失败或播放超时（7.5 秒）后，插件会清理该目录和文件。不会执行用户指定的命令，不传入原文件路径。停用时回收计时器与播放进程。

八段内置声音用 [Surge XT](https://surge-synth-team.org/surge-xt/faq/) 独立制作。音频样本随插件离线提供，无需安装合成器。

本项目的代码、八段内置音效、插件图标及截图中的原创部分均可按 [MIT 许可](LICENSE) 单独复用，分发时请保留版权和许可声明。用户导入的音频和第三方标识按各自授权使用。

## 使用反馈

没响时，先确认主机可以试听，再看对应的任务类型、事件、勿扰时间和聚焦设置。最近提醒只记录播放成功的批次。反馈时写明 Host 和插件版本、系统、入口、任务类型、预期和实际结果即可。请遮住会话名、路径和标识。截图中的任务均为示例。

## English

Task Chimes supports CodexHost on Windows 10/11 and macOS only. Search for Task Chimes in the extension center or import the release ZIP, check that the extension is enabled, open its page and preview a chime at low volume. Sounds play on the computer running CodexHost even if settings are opened from another device. Pet Companion is optional.

Clear is the default sound style at 70% volume. Try Soft for headphones. Each style has a different chime for each event. Changing styles preserves muted alerts and custom assignments. Import one 0.05–3 second integer PCM WAV up to 4 MB to add a source menu beside each event. Turning an alert off and on preserves its source. Removing the clip returns its events to the current style. On upgrade, legacy built-in tones use Clear.

The latest alert card shows up to five batches of successfully played notifications, including grouped events. Previews never overwrite it and actual alerts take priority. On local pages, matched chat titles can be hidden under Other settings. When supported, Open chat uses the standalone CodexHost window on the host. Remote pages hide titles and navigation. The card and its identifiers live only in backend memory.

**Remote alerts** require CodexHost 0.72.0 or later on the receiving computer. In the local Web interface, edit each verified device, turn on “Notify local plugins” and save. This setting is off by default.

This release declares `notifications:subscribe`. Receiving hosts running CodexHost 0.50.0 through 0.71.0 support local alerts only. On earlier hosts, keep Task Chimes 0.6.1 or upgrade CodexHost before installing this release.

An authorized device can send live completions, failures, approvals and questions. Volume, quiet hours and grouping apply to both sources. A local list restriction silences all remote alerts. Otherwise, sound and the event must be on, and at least one enabled task group must allow that event.

Remote events carry no hierarchy or read state. “Main chats only” filters local tasks, so an authorized remote subtask can still make a sound. The card shows “Remote task” and the event type. On a supported local page, Open chat takes you to the remote room if available, otherwise to the remote chat. The plugin keeps identifiers for deduplication and navigation in memory and reads no remote title or conversation content.

New installs alert for local main chats only unless you authorize remote alerts. Choose “Main chats only” to turn off local subtasks, native subagents, unidentified tasks and the list restriction in one click. Expand a group to select its events. Global event switches override all groups. Use More filters for unclassified events or to restrict main chats to listed local links. Legacy Smart without local protection keeps unknown alerts and child failures and requests. Protected Smart selects main chats. Old Roots only keeps the list, Completions mutes other events and All retains subtasks. Back up settings before downgrading.

Explicit native labels take priority over delegation links. Host 0.50.0 may omit native labels. A missing record does not establish a native subagent. When necessary, new Codex chats require a complete tree and a backend read-state record (temporary watchUnread, up to 5 seconds). Known local exclusions stay muted. Other engines rely on the Host delegation tree. Missing or late metadata may lead to missed or misclassified alerts. The settings page includes an in-memory alert diagnostic that separates receipt, filtering, queueing and player return status. A successful player return cannot confirm that the sound was heard. Quiet hours follow the host clock. Manual previews still work when paused or in quiet hours.

The backend polls the bounded local activity snapshot approximately every 650 ms. Very fast transitions, restarts, sleep and disconnections can skip events. It reads no conversation content, makes no outbound network requests and keeps automatically observed task identifiers in memory. Explicitly confirmed local links are stored with preferences. Preferences and imported PCM samples stay on the host. Both players use the same volume-adjusted PCM WAV. On Windows, a fixed PowerShell command reads it from standard input and calls .NET SoundPlayer. On macOS, the plugin writes it to a private temporary directory and runs `/usr/bin/afplay` directly without a shell. It removes the file and directory after playback, cancellation, failure or a 7.5-second playback timeout. Audio is not synchronized to the exact frame of a pet card.

## Build and test

[Reporting a bug or contributing](CONTRIBUTING.md) · [MIT license](LICENSE)

Use Node.js 22.19+ and Python 3.10+. No package installation is required.

```sh
node --test tests/*.test.mjs
node scripts/icon.mjs
python scripts/package.py
```

The ZIP, icon and checksum are written to `dist/<version>/`. For optional interaction tests, run `node --test tests/page.dom.mjs` with `jsdom` available to Node. This independent community project uses the MIT license. The eight original sounds were made with [Surge XT](https://surge-synth-team.org/surge-xt/faq/). `backend/sounds.json` stores the mono 22050 Hz PCM16 samples as Base64. `tests/sounds.json` pins the SHA-256 of each master WAV, the PCM payload and the default 70% playback. The synthesizer is only needed for sound design.

The [MIT license](LICENSE) covers the code, all eight built-in sounds, the extension icon and our original work in the screenshots. You can reuse these assets separately. Include the copyright and license notices when redistributing them. Imported audio and third-party marks remain subject to their own terms.
