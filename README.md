# MuscleCat 3D

![绒毛小橘猫深蹲、摸头和卧推](docs/companion.png)

[下载 1.2.0 完整版 ZIP](https://github.com/Yukuai-pop/MuscleCat-3D/releases/download/v1.2.0/MuscleCat-3D-1.2.0-win-x64.zip) · [下载 1.0.0 轻量版 EXE](https://github.com/Yukuai-pop/MuscleCat-3D/releases/download/v1.0.0/MuscleCat-3D.exe) · [版本记录](https://github.com/Yukuai-pop/MuscleCat-3D/releases)

## 1.2 完整版

在 Windows x64 上完整解压 ZIP，打开目录中的 **MuscleCat-3D.exe**。请把 EXE 和同目录文件一起保留。程序未经代码签名。运行时无需安装 Node.js 或 Blender。两个版本的程序和设置分开，建议同时只启动一个。

| 操作 | 效果 |
| --- | --- |
| 单击、双击、拖动 | 摸头、举哑铃、移动并记住位置 |
| 右键小猫或托盘图标 | 左右散步、自由活动、休息、弯举、深蹲、卧推、喝水和小睡 |
| 右键 → 设置 | 改名字、调整大小和活动频率、开关彩蛋、修改祝福、配置任务提示 |
| 播放状态演示 | 用模拟数据预览任务提醒，不计入完成次数 |
| 双击托盘图标 | 隐藏或显示小猫。要同时停止监听，请使用「暂停活动与监听」 |

### 本地任务提示

默认关闭全部监听、开机自启和系统通知。需要时在设置中单独勾选 Codex、DeepSeek Harness、Kimi Code、Claude Code 或 OpenCode。可以选择日志目录。开启后程序在本机解析对应工具的会话日志，日志可能包含对话正文。气泡显示状态、项目名、用时和预设的任务短语。不会代为审批或上传日志。点击项目名只允许打开设置里手工登记的对应文件夹。

**Codex 联动**　开启后会跟踪本地会话文件的新增记录，默认查找 `CODEX_HOME` 或用户目录下 `.codex` 里的 `sessions`。文件变化会触发检查，定时轮询用作补充。支持思考、工具执行、待确认、完成、失败、取消和明确的额度不足事件。异步提问尚未得到回答时，气泡会在后续工作状态旁保留提示。工具执行结束不会单独算作任务完成。

启动时最多检查 4 个最近两分钟有更新的普通会话文件，每个读取至多 64 KiB 的文件头和 256 KiB 的末尾数据。只恢复最近的进行中状态，不重放历史通知和完成计数。如果末尾全是大段输出，可能要等下一条状态事件。常规监听最多追踪最近 24 个会话文件。普通日志中超过 128 KiB 的单条记录会被跳过。压缩归档仍走独立的增量解析流程。实际识别取决于 Codex 版本和日志格式，长时间无事件会提示状态未知。

配置保存在 `%APPDATA%\MuscleCat-3D-Companion\settings.json`。开关和目录仅在本机保存。上一个版本见 [1.1.0](https://github.com/Yukuai-pop/MuscleCat-3D/releases/tag/v1.1.0)。

### 内存与验证

播放器根据接下来的动作帧选择需要解码的图集，隐藏或暂停时会释放位图，软件合成与主进程共享进程空间。渲染窗口继续使用沙箱和上下文隔离。

同一台 Windows x64 机器的单轮短测，默认尺寸，每 0.5 秒汇总一次各进程的工作集。测试使用独立配置和合成任务。工作集合计可能重复计算共享页，结果仅供对照。

| 场景 | 1.1.0 | 1.2.0 |
| --- | ---: | ---: |
| 待机 7 秒 | 333.4 MiB | 260.8 MiB |
| 执行任务 9 秒 | 373.1 MiB | 270.1 MiB |
| 隐藏 4 秒 | 338.5 MiB | 266.7 MiB |

在 Windows 上构建后，从 `companion` 目录运行 `node tests/bench.cjs` 可重复内存测试。`node tests/live-codex.cjs --live-codex` 会临时打开使用独立设置的测试窗口，读取真实的本机 Codex 会话事件约 30 秒，请在有任务时运行。它只输出状态、动作名和是否检测到项目等诊断信息。常规自动化测试不连接真实会话。

### 修改 1.2

在 Windows x64、Node.js 24 环境从仓库根目录运行以下命令。仓库已包含 15 组动画，共 538 帧。每张透明 WebP 图集最多 8 帧，目标帧率为 30 fps。

```powershell
Set-Location companion
npm ci
npm test
npm start
# 从托盘退出后再构建
npm run build:win
node tests/desktop.cjs
```

构建结果位于 `out/MuscleCat-3D-1.2.0`。桌面测试使用独立临时配置、模拟日志和实际打包的窗口。播放器位于 [pet.mjs](companion/src/renderer/pet.mjs)，动作衔接位于 [motion.mjs](companion/src/shared/motion.mjs)，五种工具的解析逻辑位于 [adapters](companion/src/main/adapters)。

要重做新增动作，编辑 [extra.py](model/extra.py)。已安装 Blender 5.3.1 并加入 PATH 时，从仓库根目录运行以下命令。修改代码或设置界面无需重渲染。

```powershell
.\model\rebuild.ps1 -ModelOnly
blender -b --factory-startup --disable-autoexec .\model\MuscleCat-Rig.blend --python-exit-code 1 -P .\model\actions.py -- extra
Set-Location companion
npm run assets
npm run build:win
```

新增动作在 Blender 中逐帧计算骨骼和道具姿势，使用对称帧收势。基础动画和动作间转身帧沿用 1.0 的资产。修改基础造型时请去掉 `-ModelOnly`，以便一并重画基础动画。

### 来源与许可

[companion](companion/) 基于 MuscleCat Contributors 的 MIT 许可桌宠源码，保留其[原始许可声明](companion/LICENSE)。本项目改用绒毛橘猫模型与动画，重写了帧调度、动作衔接和打包流程，修复了关闭监听后的旧状态、隐藏恢复及大文件增量读取等问题。新代码和美术采用 [MIT 许可](LICENSE)。

---

## 1.0 轻量版

![绿发带小橘猫散步、休息和举哑铃](docs/cover.png)

一只住在 Windows 桌面上的绒毛橘猫。它会眨眼、动耳朵、左右散步，还会用右爪举哑铃。用 Blender 制作骨骼动画，桌面端按每秒 30 帧播放带透明通道的预渲染画面。

[下载 Windows x64 单文件版](https://github.com/Yukuai-pop/MuscleCat-3D/releases/download/v1.0.0/MuscleCat-3D.exe) · [所有版本](https://github.com/Yukuai-pop/MuscleCat-3D/releases) · [反馈问题](https://github.com/Yukuai-pop/MuscleCat-3D/issues)

### 启动轻量版

在装有 .NET Framework 4.8 的 64 位 Windows 上双击 `MuscleCat-3D.exe`。初次启动时，小猫位于主屏幕右下角。程序未做数字签名，可在发布页核对 SHA-256。无需安装 Blender，无需联网。

| 操作 | 效果 |
| --- | --- |
| 拖动小猫 | 移动到屏幕上的其他位置 |
| 双击小猫 | 开始举哑铃 |
| 右键小猫或托盘图标 | 选择自由活动、休息、向左走、向右走或举哑铃 |
| 右键 → 小猫大小 | 选择 144、192、240 或 320 像素的画布 |
| 双击托盘图标 | 隐藏或显示小猫 |
| 右键托盘图标 → 回到主屏右下角 | 在切换显示器或找不到小猫时恢复位置 |
| 右键 → 退出 | 保存位置、大小和置顶选项并退出 |

小猫会走完一轮步子或放下哑铃再换动作。手动散步到达屏幕边缘后会停下。选「自由活动」可恢复自动轮换。暂停和隐藏都会停止动画计时器。

配置保存在 `%LOCALAPPDATA%\MuscleCat-3D\settings.txt`。1.0 轻量版独立运行，不读取其他桌宠的配置，不监控其他应用，也不注册开机启动。

### 修改和运行轻量版

在 Windows PowerShell 或 PowerShell 7 中运行以下命令。仓库内含全部 268 帧透明 PNG，日常修改行为或菜单可以跳过渲染。

```powershell
git clone https://github.com/Yukuai-pop/MuscleCat-3D.git
Set-Location MuscleCat-3D
.\build.ps1
.\out\MuscleCat-3D.exe
```

脚本调用 Windows 的 .NET Framework 64 位 C# 编译器，将帧和图标嵌入单文件 EXE。再次构建前，请退出从该输出目录启动的程序。要看到新代码的效果，还需退出已运行的其他 1.0 实例。

| 想改什么 | 打开哪个文件 |
| --- | --- |
| 休息时长、散步距离、举哑铃次数、换动作时机 | [src/Motion.cs](src/Motion.cs) |
| 菜单、拖动、大小、置顶、托盘和设置 | [src/Pet.cs](src/Pet.cs) |
| 透明窗口、阴影和帧缓存 | [src/Surface.cs](src/Surface.cs) |
| 毛发、脸型、发带和护腕 | [model/ginger.py](model/ginger.py) |
| 眼睛、眨眼和瞳孔控制 | [model/eyes.py](model/eyes.py) |
| 全身骨骼、动作曲线和哑铃 | [model/rig.py](model/rig.py)、[model/actions.py](model/actions.py) |
| 视角、透明渲染、动作过渡 | [model/render.py](model/render.py) |

### 在 Blender 里编辑

制作时使用 Blender 5.3.1。若 Blender 已加入 PATH，可以直接用以下命令。也可以加 `-Blender 'C:\Tools\Blender\blender.exe'` 指定路径。

```powershell
# 只生成模型、骨骼和三个可编辑的动作工程
.\model\rebuild.ps1 -ModelOnly

# 从脚本重新生成工程，同时重渲染所有桌宠画面
.\model\rebuild.ps1

# 仅在同一轮渲染中断后使用，跳过已有 PNG
.\model\rebuild.ps1 -Resume
```

重建会覆盖同名工程。手工修改前请先另存副本。生成的 `.blend` 文件由 Git 忽略。希望保留修改历史时，将参数同步到制作脚本，或单独备份手工编辑的工程。

打开 `model/MuscleCat-Rig.blend` 编辑骨骼，打开 `MuscleCat-Idle.blend`、`MuscleCat-Walk.blend` 和 `MuscleCat-Curl.blend` 查看动作。步行左右方向分别渲染以保留护腕位置。待机 96 帧，左右步行各 32 帧，举哑铃 72 帧，另有 36 帧过渡。过渡在退出动作时反向播放。改动帧数时需要同步调整 `build.ps1` 和 `Motion.Frames`。

### 测试

```powershell
.\build.ps1 -Test
```

在没有窗口遮挡主屏右下角的交互式 Windows 会话中运行。测试会临时显示小猫，检查动作顺序、屏幕边界、所有画面的透明度、GDI 资源回收、点击穿透、暂停、隐藏、缩放和菜单，并输出 10 秒内的画面提交速率、CPU 和工作集。测试不写入个人设置。

### 许可

本仓库的程序、角色制作脚本和随附渲染帧采用 [MIT 许可](LICENSE)。
