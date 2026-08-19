<div align="center">

# Sparrow

### It's just Markdown. Don't hire a deity.

A tiny, fast, local-first Markdown reader & editor for macOS and Windows.

Under 10MB · Boots in a blink · No account · No cloud · No telemetry

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![macOS](https://img.shields.io/badge/platform-macOS-lightgrey.svg)](https://github.com/maoruibin/sparrow/releases/latest)
[![Windows](https://img.shields.io/badge/platform-Windows-blue.svg)](https://github.com/maoruibin/sparrow/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/maoruibin/sparrow/total.svg)](https://github.com/maoruibin/sparrow/releases/latest)

[⬇ Download](#download--install) · [🌐 Website](https://maoruibin.github.io/sparrow/) · [✨ Features](#features) · [⭐ Star](https://github.com/maoruibin/sparrow)

**English** · [简体中文](./README.md)

</div>

---

Your tools should serve you — not the other way around. Sparrow (麻雀) is a 10MB bird that mops the floor with bloated Markdown heavyweights. Open a file, read it beautifully, jot a note, paste an image, done. **Free. Open source. Local. Minimal.**

> 写个 Markdown，不用请尊佛。

## Why Sparrow

You just want to read or write some Markdown. You probably don't want to:

- **Pay** for a Markdown editor — Typora went paid.
- **Boot a 100MB+ IDE** to glance at one note — VS Code takes long enough to make tea.
- **Sign in, sync, or upload** your notes to someone's server.

Sparrow exists to fix that. It lands on your desktop and stays out of the way.

| | Sparrow | Typora | VS Code |
| :--- | :---: | :---: | :---: |
| Install size | **~10MB** | ~80MB | ~100MB+ |
| Price | **Free** | Paid | Free |
| Open source | **Yes** | No | Yes |
| Startup | **Instant** | Fast | Slow |
| Markdown out of the box | ✅ | ✅ | needs extension |

## Screenshots

<!-- TODO: drop screenshots into docs/screenshots/ and link here -->
<!-- ![hero](docs/screenshots/hero.png) -->

> 📸 Screenshots coming soon.

## Features

- **📖 Reading first** — markdown-it rendering + GFM (tables, task lists, strikethrough, footnotes)
- **🎨 Code highlighting** — highlight.js, common languages, light/dark adaptive
- **📊 Diagrams** — Mermaid lazy-loaded, only when you actually use it
- **✏️ Source editing** — CodeMirror 6, toggle read/edit with `⌘/Ctrl+E`
- **🌲 File tree** — drag a folder in, get a directory tree; right-click to create / rename / delete
- **📑 Multi-tab** — open many docs at once; reopen where you left off after restart
- **🖼️ Image hosting** — paste or drag an image → upload to S3-compatible storage, or save locally
- **🗂️ Plain text too** — `.txt`, `.json`, `.log`, code files… open and edit anything text
- **🌙 Themes** — light / dark / follow system
- **🍎 Native feel** — macOS traffic lights / Windows frameless custom title bar with built-in MiSans font
- **🪶 Deeply integrated** — Finder "New File" Quick Action (macOS), `.md`/`.txt` file associations, single-instance forwarding

## Download & Install

Latest release: **[github.com/maoruibin/sparrow/releases/latest](https://github.com/maoruibin/sparrow/releases/latest)**

### macOS

Download the `.dmg` for your chip:

- **Apple Silicon (M1/M2/M3…)** → `*_aarch64.dmg`
- **Intel** → `*_x64.dmg`

#### Blocked by macOS on first launch?

Sparrow is free & open source without a paid Apple Developer certificate, so Gatekeeper may challenge the first launch. Two cases:

**"Cannot verify the developer"** (common on v1.0.6+):

1. Right-click Sparrow in Applications → **Open**, then confirm in the dialog;
2. Or go to **System Settings → Privacy & Security** and click **Open Anyway** at the bottom.

**"App is damaged and should be moved to the Trash"** (older builds; right-click Open won't help):

1. Open Terminal (Spotlight-search `Terminal`);
2. Paste this and press Enter:

   ```bash
   xattr -cr /Applications/Sparrow.app
   ```

3. Launch Sparrow normally.

> The app itself is fine — this is macOS's routine check for non-notarized apps. The command just removes the quarantine flag added by the download.

### Windows

Download `*_x64-setup.exe` (NSIS installer, installs per-user — **no admin required**).

## Keyboard Shortcuts

Mac uses `⌘`, Windows uses `Ctrl`:

| Key | Action |
| :--- | :--- |
| `⌘/Ctrl+O` | Open file |
| `⌘/Ctrl+⇧+O` | Open folder |
| `⌘/Ctrl+N` | New window |
| `⌘/Ctrl+T` | New file |
| `⌘/Ctrl+S` | Save |
| `⌘/Ctrl+⇧+S` | Save as |
| `⌘/Ctrl+E` | Toggle read / edit |
| `⌘/Ctrl+P` | Quick switcher (recent files) |
| `⌘/Ctrl+F` | Find & replace in file (`⌥⌘F` for replace) |
| `⌘/Ctrl+⇧+B` | Toggle sidebar |
| `⌘/Ctrl+W` | Close document |
| `⌘/Ctrl+,` | Settings |

## Development

```bash
pnpm install
pnpm tauri dev
```

Build for the current platform:

```bash
pnpm tauri build
```

Releases are produced by CI: push a `v*` tag → [`.github/workflows/release.yml`](./.github/workflows/release.yml) builds macOS (aarch64 + x86_64) and Windows (x64) and attaches them to a draft GitHub Release.

## Tech Stack

Tauri 2 · React 19 · markdown-it · highlight.js · Mermaid · CodeMirror 6 · Rust

## Contributing

Issues and PRs are welcome. For UI work, read [`design.md`](./design.md) first — it's the single source of truth for layout, type, color tokens, icons and motion.

## License

[MIT](./LICENSE) © 2026 gudong

## Brand Story

> A sparrow taps the window — *dong, dong*. It's the first bird to leave the Dong-Dong flock (仓咚咚、听咚咚、梦咚咚): the others all live up in the cloud, but this one insisted on landing right on your desktop. Small thing, long flight. It just wants to keep you company while you write.
