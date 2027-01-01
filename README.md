# MuscleCat 3D

![绿发带小橘猫散步、休息和举哑铃](docs/cover.png)

一只住在 Windows 桌面上的绒毛橘猫。它会眨眼、动耳朵、左右散步，还会用右爪举哑铃。用 Blender 制作骨骼动画，桌面端按每秒 30 帧播放带透明通道的预渲染画面。

[下载 Windows x64 单文件版](https://github.com/Yukuai-pop/MuscleCat-3D/releases/latest/download/MuscleCat-3D.exe) · [所有版本](https://github.com/Yukuai-pop/MuscleCat-3D/releases) · [反馈问题](https://github.com/Yukuai-pop/MuscleCat-3D/issues)

## 让小猫出现在桌面上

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

配置保存在 `%LOCALAPPDATA%\MuscleCat-3D\settings.txt`。本项目独立运行，不读取其他桌宠的配置，不监控其他应用，也不注册开机启动。

## 修改和运行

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

## 许可

本仓库的程序、角色制作脚本和随附渲染帧采用 [MIT 许可](LICENSE)。
