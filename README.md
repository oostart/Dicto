<div align="center">
  <img src="build/icon.png" width="120" alt="Dicto logo" />
  <h1>Dicto</h1>
  <p><strong>把听到的，写成记得住的。</strong><br />本地音视频精听与听写训练应用</p>
  <p>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="License: Apache-2.0" /></a>
    <img src="https://img.shields.io/badge/Electron-31-47848F?logo=electron&logoColor=white" alt="Electron 31" />
    <img src="https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=white" alt="React 18" />
    <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.7" />
  </p>
  <p><a href="#中文">中文</a> · <a href="#english">English</a></p>
</div>

---

## 中文

Dicto 是一款本地优先的桌面听力训练工具。把真实的音视频素材拖进来，AI 会自动生成带句级时间轴的字幕；你可以在时间轴上校对句子，再进入听写页逐词默写，用正确字符数和用时记录每一次进步。字幕与练习数据只保存在这台电脑上。

![Dicto 材料库](docs/studio.png)

### 先听一个 25 秒的故事

在空材料库中点击「试听示例课」即可开始 **Two Moons**。这节课包含六句英文旁白和逐句时间轴，无需下载模型或配置 API Key。第一次点击会将它加入本地练习库，材料库重新清空时可再次添加。[示例课与插画来源](docs/two-moons.md)

1. 听完一句，连同标点一起写下来。按 `Tab` 重播，也可以打开「单句循环」，让每句间隔约 0.85 秒自动重播。右上角可查看快捷键、隐藏视频或进入全屏。
2. 卡住时按 `Alt+H` 看首字母，再按一次看完整单词。写完一句后，若有错键或使用过提示，它就会进入「难句回练」。再次完成且没有错键和提示时，该句自动移出。
3. 按 `Esc` 离开，已完成的句子会保留。回练只更新难句和统计，不移动正常听写的位置，也不增加完成轮数。

![Dicto 逐句听写](docs/practice.png)

[深色听写界面](docs/practice-dark.png) · [字幕校对界面](docs/editor.png)

材料库置顶最近练过的材料。结束听写后，小结会列出正确字符数、用时、速度和待回练句数。WPM 按本次所有句子已正确输入的字符总数计算，每五个字符折算一个词。升级会保留原有进度，难句和七天统计从升级后开始记录。重置本轮保留历史，删除材料会一并删除相关记录。

### 功能特性

- **多格式导入**：支持 MP4、MKV、MOV、MP3、WAV、M4A，导入时用 FFmpeg 抽离轻量音频；原始音视频不会被复制进练习库，只保存路径引用。
- **三种识别引擎**：
  - Groq `whisper-large-v3-turbo`（云端，速度快）
  - 通义 Qwen ASR（阿里云百炼，按 3 分钟切片识别）
  - 本地 `faster-whisper`（离线运行，CPU INT8 推理，音频不出本机；Python、依赖与 base.en / small.en 模型随包内置）
- **大文件自动切片**：超过接口大小限制的音频会自动切分并并发识别，再按时间偏移合并为完整字幕。
- **字幕校对**：波形 + 时间轴可视化，拖动句子边界、缩放时间轴、吸附对齐、在光标处拆分或合并下一句、精确到 0.01 秒的时间微调。
- **听写练习**：音频模式居中显示英文和当前句波形，视频模式在上方显示画面。听写键音默认关闭，可在设置中开启。
- **分享包 `.lwpack`**：导出包含原始音视频与已校对字幕的分享包，对方导入后无需重新识别即可直接练习。
- **本地优先与数据迁移**：使用 SQLite 存储；可在设置中整体迁移数据目录，流程为复制 → 校验 → 切换 → 清理，任一步失败都会回滚并重启。
- **双语界面**：在「设置 → 通用与外观」切换中文或 English，并选择浅色、深色或跟随系统。

### 技术栈

| 层级 | 技术 |
| --- | --- |
| 桌面框架 | Electron 31 + electron-vite 2 |
| 界面 | React 18 + TypeScript 5.7 + Tailwind CSS 3 |
| 状态管理 | Zustand |
| 音频可视化 | wavesurfer.js 7 |
| 本地存储 | better-sqlite3（SQLite） |
| 媒体处理 | ffmpeg-static + fluent-ffmpeg |
| 本地语音识别 | Python 3 + faster-whisper（CTranslate2，CPU INT8） |
| 云端语音识别 | Groq Whisper API / 阿里云百炼 Qwen ASR |

### 目录结构

```text
Dicto/
├─ electron/          # 主进程：窗口、IPC、数据库、识别调度、分享包、数据迁移
├─ src/               # 渲染进程
│  ├─ components/     # 项目库、字幕校对、听写练习、设置等界面
│  ├─ hooks/          # 时间轴播放 / 拖拽 / 缩放、听写会话
│  ├─ i18n/           # 中文与英文文案
│  ├─ stores/         # 全局状态
│  └─ utils/          # 文本比对、波形、格式化
├─ python/            # 本地 faster-whisper HTTP 服务源码与依赖清单
├─ scripts/           # 跨平台本地识别运行时与模型准备脚本
├─ .github/workflows/ # GitHub Actions 发布工作流
├─ build/             # 应用图标等打包资源
├─ data/              # 开发环境本地数据（数据库 / 模型 / 项目，已忽略）
├─ dist/local-runtime/# 打包时生成的 Python、依赖与双模型（已忽略）
└─ release/           # 打包产物（已忽略）
```

### 环境要求

- Node.js 18+
- npm（仓库包含 `package-lock.json`）
- 最终用户无需安装 Python；Windows、macOS、Linux 安装包均内置本地识别运行环境与两个模型
- 仅开发本地识别服务时需要 Python 3.10+（推荐 3.11–3.13）
- 无需单独安装 FFmpeg，`ffmpeg-static` 会随依赖提供

### 快速开始

```bash
git clone https://github.com/oostart/Dicto.git
cd Dicto
npm install
```

`npm install` 完成后会自动执行 `electron-rebuild -f -w better-sqlite3`，为当前 Electron 版本重建原生模块。

如需在开发环境使用本地识别，创建项目内的 Python 虚拟环境（安装后的应用不需要这一步）：

```powershell
# Windows
python -m venv .venv
.venv\Scripts\python -m pip install -r python\requirements.txt
```

```bash
# macOS / Linux
python3 -m venv .venv
.venv/bin/python -m pip install -r python/requirements.txt
```

启动开发环境：

```bash
npm run dev
```

应用会优先使用项目内的 `.venv`；若想使用其他 Python 环境，可通过环境变量 `LISTENWRITE_PYTHON` 指定解释器路径。

### 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动开发环境（electron-vite，渲染进程支持热更新） |
| `npm run build` | 编译主进程、预加载脚本与渲染进程到 `out/` |
| `npm run typecheck` | 运行 TypeScript 类型检查（`tsc --noEmit`） |
| `npm run test` | 运行 Vitest 单元测试 |
| `npm run prepare:local-runtime` | 为当前平台准备独立 Python、识别依赖与 base.en / small.en 模型 |
| `npm run pack` | 准备本地识别资源并用 electron-builder 打包，产物输出到 `release/` |
| `npm run rebuild` | 强制重建 better-sqlite3 原生模块 |

打包脚本在 Windows x64 使用 python.org 嵌入式 Python，在 macOS x64/ARM64、Linux x64/ARM64 使用 python-build-standalone，并把依赖与两个模型写入 `dist/local-runtime/`。原生依赖不能跨平台复用，请在对应系统和架构的构建机上分别执行打包。打包机需要联网；无法直连 Hugging Face 时可设置 `HF_ENDPOINT=https://hf-mirror.com`，也可通过 `DICTO_PIP_INDEX` 指定 pip 源。

### 发布流程

推送 `v*` 标签即可由 GitHub Actions 自动构建三平台安装包并创建 Release：

```bash
git tag v1.0.1
git push origin v1.0.1
```

工作流位于 [.github/workflows/release.yml](./.github/workflows/release.yml)，分两个阶段：

1. **build**：Windows x64、macOS arm64、Linux x64 三个运行器并行执行 `npm ci` → `npm run typecheck` → `npm run pack`，安装包作为 artifact 上传。
2. **publish**：等三个平台全部成功后才汇总产物创建 Release；任一平台失败则不发布，避免留下残缺版本。

约定与注意事项：

- 安装包版本号取自标签（`v1.0.1` → `1.0.1`），构建时自动写入 `package.json`，不需要手动改版本。
- **已推送的标签不要移动**，它代表一次确定的源码快照；需要修复时请打新标签重新发布。
- Windows 构建固定使用 `windows-2022`：`@electron/rebuild` 内置的 node-gyp 只识别到 Visual Studio 2022，而 `windows-latest` 已迁移到 Visual Studio 2026，会在编译 `better-sqlite3` 时报 `Could not find any Visual Studio installation to use`。升级到 `@electron/rebuild@4`（需要 Node 22）后可解除该限制。
- 产物未做代码签名：Windows 会出现 SmartScreen 提示，macOS 首次打开需在「系统设置 → 隐私与安全性」中放行。
- 安装包内置 Python、识别依赖与两个 Whisper 模型，单平台约 700MB 以上，Release 上传较慢属于正常现象。
- 目前只构建 macOS arm64；需要支持 Intel Mac 时，在矩阵中增加 `macos-15-intel` 运行器并同步准备 x64 运行时。

### 使用流程

1. **选择识别引擎**：打开右上角设置，选择 Groq、通义 Qwen 或本地 Whisper，并填写对应 API Key（本地引擎无需密钥）。
2. **导入音视频**：在材料库点击「导入 → 导入音视频」或直接拖入文件，命名后开始识别。
3. **校对字幕**：按 `Ctrl+F` 或 `⌘F` 搜索字幕，按回车跳到下一处匹配。在时间轴上调整句子边界和文本，按住 `Shift` 拖动标尺框选练习区间。
4. **开始听写**：从校对页或材料右侧的播放按钮进入听写。按 `Ctrl+Enter` 提前结束并查看本次小结。
5. **分享材料**：打开材料行末尾的「更多」菜单，导出 `.lwpack` 分享包。对方在「导入 → 导入分享包」中选中即可练习。

校对页默认快捷键

| 快捷键 | 作用 |
| --- | --- |
| `Space` | 播放 / 暂停 |
| `Tab` | 从练习区间起点重播 |
| `←` / `→` | 前后 1 秒（加 `Shift` 为 0.1 秒） |
| `Shift` + 拖动标尺 | 框选练习区间 |
| `Ctrl` + 滚轮 | 缩放时间轴 |
| 双击字幕块 | 试听该句 |

### 数据与隐私

- 开发环境数据位于项目根目录 `data/`；打包版位于 `%APPDATA%\Dicto\data`（macOS 为 `~/Library/Application Support/Dicto/data`，Linux 为 `~/.config/Dicto/data`）。
- 数据目录包含 `database.sqlite` 与项目音频 `projects/`；自定义位置记录在 `data-location.json`，路径不可用时会自动回退默认目录。
- 安装版的识别组件与两个模型位于安装目录 `resources/local-runtime`，不复制到数据目录，也不参与数据迁移；开发环境仍可能在 `data/models` 缓存模型。
- 无账号、无遥测、无统计上报。
- 选择云端引擎时，仅抽离后的音频会发送给对应服务用于识别；字幕与练习记录始终保存在本机。
- 原始音视频不会被复制进练习库，只保存路径引用；源文件移动后可在播放器中重新定位。

### 常见问题

**`better-sqlite3` 报 ABI / 版本不匹配**
执行 `npm run rebuild`，确保原生模块与当前 Electron 版本一致。

**提示安装包中的本地识别组件或模型不完整**
安装包可能损坏或资源缺失，请重新下载并安装 Dicto；无需自行安装 Python 或模型。

**Groq 返回 403**
通常是网络或代理节点被拒绝，更换可用网络后重试。

**数据目录迁移耗时较长 / 中断**
迁移会复制全部项目与数据库，请保持应用开启；失败时会自动回滚到原目录并重启。

### 许可证

本项目基于 [Apache License 2.0](./LICENSE) 开源，版权归 Copyright 2026 oostart 所有。

### 致谢

感谢 Electron、React、electron-vite、Tailwind CSS、Zustand、wavesurfer.js、better-sqlite3、FFmpeg / ffmpeg-static、python-build-standalone、faster-whisper，以及 Groq 与阿里云百炼提供的语音识别服务。各依赖的许可条款请参阅其各自仓库。

---

## English

Dicto is a local-first desktop trainer for intensive listening and dictation. Drop in real audio or video material, let AI generate sentence-level timed subtitles, proofread them on a timeline, then open Dictation and type what you hear word by word. Subtitles and practice records stay on your own machine.

### Try a 25-second story

In an empty library, select **Try a sample** to start [Two Moons](docs/two-moons.md). This six-sentence English lesson comes with timed captions and works offline without a model or API key. It joins your library on first use and can be removed and added again.

1. Type what you hear, including punctuation. Press `Tab` to replay or turn on **Loop** for automatic repeats with a short pause. The top right controls show shortcuts, hide video or switch to full screen.
2. Press `Alt+H` once for an initial and twice for a word. Completing a sentence with a mistake or a hint adds it to **Review**. A clean attempt clears it.
3. Press `Esc` to leave. Completed sentences are saved. Review keeps your regular position and round count intact.

The library puts your most recent practice first. The session summary includes correct characters, elapsed time, speed and sentences to review. Speed uses all correct characters in the session, with five characters per word. Existing progress is preserved. Review and weekly counts start at upgrade. Resetting a round keeps your history. Deleting a project removes its history.

[Library preview](docs/studio.png) · [Practice preview](docs/practice.png)

[Library](docs/studio.png) · [Dictation](docs/practice.png) · [Dark mode](docs/practice-dark.png) · [Subtitle editor](docs/editor.png)

### Features

- **Multi-format import**: MP4, MKV, MOV, MP3, WAV and M4A. FFmpeg extracts a lightweight audio track on import; the original media is referenced by path and never copied into your library.
- **Three recognition engines**:
  - Groq `whisper-large-v3-turbo` (cloud, fast)
  - Qwen ASR via Alibaba Cloud Bailian (3-minute chunks)
  - Local `faster-whisper` (fully offline, CPU INT8 inference, audio never leaves the machine; Python, dependencies and both models are bundled)
- **Automatic chunking**: audio larger than an API limit is split, transcribed concurrently and merged back into a single sentence-level timeline.
- **Subtitle proofreading**: waveform plus timeline, draggable sentence boundaries, zoom, snapping, split at cursor or merge with the next sentence, and time adjustment down to 0.01 s.
- **Dictation practice**: type above the current waveform, with optional video and full screen. Results show correct characters, elapsed time and a saved practice record; strict case matching is optional.
- **Share pack `.lwpack`**: export the original media together with proofread subtitles, so others can practice immediately without re-running recognition.
- **Local-first with relocatable data**: SQLite storage, and a settings option that migrates the whole data directory through copy → verify → switch → clean, rolling back and restarting on any failure.
- **Bilingual UI**: switch between 中文 and English at any time, plus a frameless custom title bar and a default playback rate.

### Tech Stack

| Layer | Technology |
| --- | --- |
| Desktop shell | Electron 31 + electron-vite 2 |
| UI | React 18 + TypeScript 5.7 + Tailwind CSS 3 |
| State | Zustand |
| Audio visualization | wavesurfer.js 7 |
| Local storage | better-sqlite3 (SQLite) |
| Media processing | ffmpeg-static + fluent-ffmpeg |
| Local speech recognition | Python 3 + faster-whisper (CTranslate2, CPU INT8) |
| Cloud speech recognition | Groq Whisper API / Alibaba Cloud Bailian Qwen ASR |

### Project Structure

```text
Dicto/
├─ electron/          # Main process: window, IPC, database, ASR orchestration, share packs, data migration
├─ src/               # Renderer
│  ├─ components/     # Library, subtitle editor, dictation arena, settings
│  ├─ hooks/          # Timeline playback / drag / zoom, dictation session
│  ├─ i18n/           # Chinese and English strings
│  ├─ stores/         # Global state
│  └─ utils/          # Text matching, waveform, formatting
├─ python/            # Local faster-whisper HTTP service source and dependency list
├─ scripts/           # Cross-platform local runtime and model preparation scripts
├─ .github/workflows/ # GitHub Actions release workflow
├─ build/             # Packaging assets such as the app icon
├─ data/              # Local dev data (database / models / projects, ignored)
├─ dist/local-runtime/# Generated Python, dependencies and both models (ignored)
└─ release/           # Build output (ignored)
```

### Requirements

- Node.js 18+
- npm (the repo ships a `package-lock.json`)
- End users do not need Python; Windows, macOS and Linux packages bundle the local recognition runtime and both models
- Python 3.10+ (3.11–3.13 recommended) is only needed when developing the local recognition service
- No separate FFmpeg installation required; `ffmpeg-static` provides the binary

### Getting Started

```bash
git clone https://github.com/oostart/Dicto.git
cd Dicto
npm install
```

The `postinstall` hook runs `electron-rebuild -f -w better-sqlite3` to rebuild the native module against the current Electron version.

For local recognition during development, create a project-local Python environment (installed apps do not need this):

```powershell
# Windows
python -m venv .venv
.venv\Scripts\python -m pip install -r python\requirements.txt
```

```bash
# macOS / Linux
python3 -m venv .venv
.venv/bin/python -m pip install -r python/requirements.txt
```

Start the dev environment:

```bash
npm run dev
```

The app prefers the `.venv` inside the project. To use another interpreter, point `LISTENWRITE_PYTHON` at it.

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start electron-vite in dev mode with renderer HMR |
| `npm run build` | Compile main, preload and renderer into `out/` |
| `npm run typecheck` | Run the TypeScript type checker (`tsc --noEmit`) |
| `npm run test` | Run unit tests with Vitest |
| `npm run prepare:local-runtime` | Prepare standalone Python, recognition dependencies and both models for the current platform |
| `npm run pack` | Prepare local recognition resources and package with electron-builder into `release/` |
| `npm run rebuild` | Force a rebuild of the better-sqlite3 native module |

The packaging script uses the python.org embeddable distribution on Windows x64 and python-build-standalone on macOS x64/ARM64 and Linux x64/ARM64, then writes dependencies and both models into `dist/local-runtime/`. Native dependencies are not portable across targets, so package each operating system and architecture on a matching build machine. The build machine needs network access; set `HF_ENDPOINT=https://hf-mirror.com` if Hugging Face is unreachable, or use `DICTO_PIP_INDEX` to choose a pip index.

### Releasing

Push a `v*` tag and GitHub Actions builds the installers for every supported platform and creates a GitHub Release:

```bash
git tag v1.0.1
git push origin v1.0.1
```

The workflow lives in [.github/workflows/release.yml](./.github/workflows/release.yml) and runs in two stages:

1. **build** — the Windows x64, macOS arm64 and Linux x64 runners run `npm ci` → `npm run typecheck` → `npm run pack` in parallel and upload their installers as artifacts.
2. **publish** — runs only after every platform succeeds, then creates a single Release from all artifacts, so a half-finished release is never published.

Conventions and caveats:

- The installer version comes from the tag (`v1.0.1` → `1.0.1`) and is written into `package.json` during the build; do not bump it by hand.
- **Never move an already-pushed tag** — it represents a fixed source snapshot. Ship a fix as a new tag.
- Windows builds are pinned to `windows-2022`: the node-gyp bundled with `@electron/rebuild` only recognises Visual Studio 2022, while `windows-latest` now ships Visual Studio 2026, where compiling `better-sqlite3` fails with `Could not find any Visual Studio installation to use`. Upgrading to `@electron/rebuild@4` (requires Node 22) removes the pin.
- Builds are unsigned: Windows shows a SmartScreen warning, and macOS requires allowing the app under System Settings → Privacy & Security on first launch.
- Installers bundle Python, the recognition dependencies and both Whisper models, so each is over ~700 MB and uploads slowly.
- Only macOS arm64 is built; add a `macos-15-intel` runner and an x64 runtime if Intel Macs must be supported.

### Usage

1. **Pick an engine**: open Settings, choose Groq, Qwen or Local Whisper and enter the matching API key (local requires none).
2. **Import media**: choose Import → Import media in the library or drop a file in, name it, and start recognition.
3. **Proofread**: use `Ctrl+F` or `⌘F` to find text and Enter to jump to the next match. Adjust sentence boundaries on the timeline. Hold `Shift` and drag the ruler to select a practice region.
4. **Practice**: start from the editor or the play button beside a title. Press `Ctrl+Enter` to end early and see the session summary.
5. **Share**: use the More menu on a library row to export a `.lwpack` file. Recipients can import it and practice right away.

Default editor shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play / pause |
| `Tab` | Replay from the start of the practice region |
| `←` / `→` | Seek 1 s (with `Shift`: 0.1 s) |
| `Shift` + drag ruler | Select a practice region |
| `Ctrl` + wheel | Zoom the timeline |
| Double-click a subtitle block | Preview that sentence |

### Data & Privacy

- Dev data lives in `data/` at the project root; packaged builds use `%APPDATA%\Dicto\data` (`~/Library/Application Support/Dicto/data` on macOS, `~/.config/Dicto/data` on Linux).
- The data directory holds `database.sqlite` and project audio under `projects/`; a custom location is stored in `data-location.json`, with automatic fallback if it becomes unavailable.
- Installed builds keep the recognition runtime and both models in `resources/local-runtime`; they are not copied into the data directory or migrated with it. Development builds may still cache models in `data/models`.
- No accounts, no telemetry, no analytics.
- With a cloud engine, only the extracted audio is sent to that provider for recognition; subtitles and practice records always stay local.
- Original media is never copied into the library, only referenced; if a source file moves you can relocate it from the player.

### FAQ

**`better-sqlite3` throws an ABI / version mismatch**
Run `npm run rebuild` so the native module matches the current Electron version.

**The installed local engine or model is incomplete**
The package may be damaged or missing resources. Download and reinstall Dicto; no separate Python or model installation is needed.

**Groq returns 403**
The network or proxy node is being rejected. Switch to a working network and retry.

**Data migration takes long or gets interrupted**
Migration copies every project and the database, so keep the app open. On failure it rolls back to the previous directory and restarts.

### License

Released under the [Apache License 2.0](./LICENSE). Copyright 2026 oostart.

### Acknowledgements

Thanks to Electron, React, electron-vite, Tailwind CSS, Zustand, wavesurfer.js, better-sqlite3, FFmpeg / ffmpeg-static, python-build-standalone, faster-whisper, and the speech recognition services from Groq and Alibaba Cloud Bailian. Please refer to each project for its own license terms.

<div align="center">
  <sub>If Dicto helps your listening practice, a star is appreciated.</sub>
</div>
