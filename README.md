![Benchport · Desktop sessions for apps, files, links and local services](.github/images/benchport-workstation.svg)

# Benchport

Bring your project back to the desktop in one step. A **session** brings together the apps, files, folders, links and local services you need for a task. Review what’s ready before launch and return to the same setup tomorrow.

<p>
  <a href="https://github.com/rfsants001/benchport/releases/download/v0.2.1/Benchport_0.2.1_x64-setup.exe"><img src=".github/images/download-windows.svg" width="292" height="66" alt="Download Benchport 0.2.1 for Windows x64 (EXE)" /></a>
  <a href="https://github.com/rfsants001/benchport/releases/download/v0.2.1/Benchport_0.2.1_aarch64.dmg"><img src=".github/images/download-macos.svg" width="292" height="66" alt="Download Benchport 0.2.1 for macOS on Apple silicon (DMG)" /></a>
</p>

<sub>v0.2.1 · Direct downloads · Unsigned builds · <a href="#download">Installation and availability</a></sub>

[First session](#first-session) · [Resource monitor](#resource-monitor) · [Themes and language](#themes-and-language) · [Screenshots](#screenshots) · [Windows and WSL](#windows-and-wsl) · [Run from source](#run-from-source)

![Split workspace running a storefront and an API with independent terminals, live CPU and memory graphs](.github/images/workspace-telemetry.png)

## Download

The buttons above download unsigned installers from [Benchport v0.2.1](https://github.com/rfsants001/benchport/releases/tag/v0.2.1). No GitHub account is required. Compare the SHA-256 digest with [SHA256SUMS.txt](https://github.com/rfsants001/benchport/releases/download/v0.2.1/SHA256SUMS.txt) before installing. A checksum verifies file contents. It does not authenticate the publisher.

| System | Install |
| --- | --- |
| Windows x64 | Quit Benchport from its tray menu, open the `.exe` and complete setup. Reopen Benchport from Start. For WSL projects, use the same Windows installer. |
| macOS (Apple silicon) | Open the `.dmg` and drag Benchport to Applications. |
| Debian / Ubuntu | Download the `.deb` from the release. Run `sudo apt install ./filename.deb` in the download folder, substituting the downloaded filename. |
| Other Linux desktops | Use the `.rpm` or mark the `.AppImage` executable and launch it. |

Your OS may warn about unsigned software. If installation is restricted, [build from source](#run-from-source) or follow your organization's software policy.

## Themes and language

The first launch of this version offers a four-step tour with animated ASCII models. Pause the animation, press **Esc** to skip, or open the relevant screen directly. Replay it from **Preferences**. Choose English or Brazilian Portuguese during the tour or later in Preferences. User content, terminal output and external diagnostics keep their original text.

Choose **Classic**, **Phosphor**, **Lagoon**, **Orchid** or **Arcade**. Each has its own colors, font stack and light, dark and system modes. System fonts vary by platform. **Reduce motion** respects the operating system setting too.

![Welcome tour with a rotating stack of ASCII tiles](.github/images/studio-welcome.png)

## Resource monitor

Open **Monitor** and choose all resources, a group (including subgroups), a session or an individual project or app. Sort by CPU or RAM, or pause sampling to inspect a reading. Add several installed applications with **Library → + Add resource → Add multiple apps**.

![Process tree metrics for a local development session and desktop application](.github/images/resource-monitor.png)

- CPU uses one logical core as 100%. The first reading can be zero while a baseline forms. WSL reports a lifetime average from the guest distribution.
- RAM sums resident memory per process. Processes shared by multiple trees count once in the total. Shared memory pages can still be included in more than one process.
- The app matches a registered executable path or a supported launcher target. It can observe a matching app started outside Benchport. It cannot attribute a specific document or browser tab to a session. A dash indicates a stopped, unsupported or unverified process.
- Project folders contribute managed runs. Links, files and folders do not get invented CPU or memory figures. Monitoring does not give Benchport control over external processes.

## First session

Choose a template such as development, design, streaming, research, data analysis or game development. You can also start with **Other** and name the session yourself.

1. In **Library → + Add resource**, register an installed app, executable or project folder. You can also scan a parent folder for projects. For services, review the discovered command and choose **Save as profile**.
2. In **Sessions → Create session**, name your routine and choose a category. Use the suggested items or add your own. Documents, folders and links can be selected directly in the editor.
3. Save and select **Open session**. Review the destinations and commands. If a file has moved, open the available items now or cancel and edit the missing path.
4. Star the session for quick access. Press **Ctrl+K** or **⌘K** to find sessions, projects and screens. The tray menu also opens favorites on supported desktops.

| Routine | What opens |
| --- | --- |
| Checkout development | Start the web client and API, wait for readiness and open a checkout link. Follow both terminals in **Workspace → Split**. |
| Brand review | Open a design file, an export folder and a reference link. If the brief is missing, keep working with the available items. |
| Video editing | Open the editor, timeline file, media folder and review page. Try the editable example in an empty session list. |

**Cancel launch** skips the remaining items. Anything already opened stays open. **Stop session** leaves shared runs active. For external apps and files, Benchport reports the request sent to the OS. Save your work and close those apps in their own windows.

## Screenshots

These captures use the compiled desktop frontend with sample projects, simulated device data and illustrative terminal output. Select any image for a full-size view.

| Sessions and favorites | Launch review |
| --- | --- |
| ![Development, design and editing sessions in Classic dark](.github/images/session-launcher.png) | ![Checking commands, links and readiness before launch](.github/images/launch-review.png) |

<details>
<summary><strong>Design and video</strong> · Recover a missing document or build a new routine in Orchid light</summary>

| Missing brand book | Video editing draft |
| --- | --- |
| ![The exports folder is available even when the brand book has moved](.github/images/resource-repair.png) | ![Video template with an editable media folder](.github/images/video-session-paper.png) |

</details>

<details>
<summary><strong>Development</strong> · Library, recipes, run history and network access</summary>

| Library | Recipes |
| --- | --- |
| ![Project folders, installed apps and saved profiles](.github/images/resource-library.png) | ![Reviewing a Node development recipe](.github/images/recipe-import.png) |
| **History** | **Network** |
| ![Recorded run with its originating session, revision, duration and output](.github/images/run-timeline.png) | ![VPN peers and private web preview settings](.github/images/network-peers.png) |

</details>

<details>
<summary><strong>Preferences</strong> · Themes, text size, density, motion and privacy</summary>

![Lagoon theme with desktop and recording preferences](.github/images/desktop-preferences.png)

</details>

## Windows and WSL

Use the native Windows app even if all your projects live in WSL 2. Check your distribution names in PowerShell.

```powershell
wsl --list --verbose
```

In **Library → + Add resource → Add folder**, browse to a path such as `\\wsl.localhost\Ubuntu\home\alex\dev\storefront`. Replace `Ubuntu` and the path with your own. Benchport reads the distribution from the share, so version checks, setup and run commands use that Linux environment. A Windows folder such as `C:\dev\storefront` uses Windows tools.

- Check **Versions and tools** on the saved profile before launching. **Workspace** distinguishes the Windows launcher from the Linux process when guest metrics are available. Linux CPU from `ps` is a lifetime average.
- Use **Locate folder** when moving a project. Review the directories that will change. Profiles with explicit working directories outside the project keep those paths.
- For a Linux build inside WSL, use [WSLg](https://learn.microsoft.com/en-us/windows/wsl/tutorials/gui-apps), follow the Linux prerequisites inside the distribution and use Linux paths.

## Sessions and recipes

**Session JSON** describes what to open. In **Sessions → More → Export**, share labels only or include portable hints such as paths relative to a base folder. Web links are optional. Queries and fragments are removed. Review the remaining names and URL paths before sharing. On import, choose the new root, verify suggested matches and bind anything missing before saving.

**Recipe JSON** describes how to prepare and run one development profile. In **Library**, choose **Runtime requirements** to set Node.js, Python or Java versions before **Export recipe**. Version 2 carries runtime requirements. [Version 1](recipe.schema.json) remains supported. In **Recipes**, inspect the JSON and commands, choose a folder and decide whether to reuse, update or copy a matching profile.

The setup plan checks installed versions and shows compatible managers for the selected environment. Options can include fnm or nvm for Node.js, SDKMAN! for Java and mise for supported runtimes. Review the target before confirming installation. Benchport stores resolved tool paths for the profile. Reopen **Runtime requirements** to revisit the plan. Only import and run commands you trust.

## History and sharing

- **History** lets you search runs by session, project, profile or status and compare a run with an earlier success. Git and tool version capture is optional. Configure retention or turn off recording of new output under **Preferences**. Existing logs and run metadata remain on disk.
- **Network** shows observed VPN peers and temporary access to a running web profile with a configured port. Reveal the private link or QR code only when needed. Revoke access from the same screen. If a refresh fails, check the last sync before assuming access has ended. ZeroTier sharing requires a verified peer address.
- **Presentation mode** masks path fields and hides private previews. Terminal output, logs, errors and system dialogs can still show sensitive text.

## Run from source

Install Git, [Rust stable](https://rustup.rs/), Node.js 20 or newer, and pnpm 9 or newer in the environment that will run Benchport. Check with `git --version`, `cargo --version`, `node --version`, and `pnpm --version`. If pnpm is missing, run `npm install --global pnpm@9`.

### Platform prerequisites

- **Debian, Ubuntu and WSL Ubuntu:** install the GTK, WebKitGTK and desktop integration development packages below.
- **Windows:** install Visual Studio Build Tools with **Desktop development with C++**, the Windows SDK, and Microsoft Edge WebView2 Runtime. Run the source commands in PowerShell for a native Windows build.
- **macOS:** install the Xcode Command Line Tools with `xcode-select --install`.
- **Fedora / Nobara:** install `webkit2gtk4.1-devel`, `gtk3-devel`, `libappindicator-gtk3-devel`, `librsvg2-devel`, `dbus-devel` and the compiler/build tools. See the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your distribution and packaging target.

On Debian or Ubuntu:

```bash
sudo apt update
sudo apt install -y git curl build-essential pkg-config libssl-dev \
  libwebkit2gtk-4.1-dev libgtk-3-dev libdbus-1-dev \
  libayatana-appindicator3-dev librsvg2-dev
```

### Clone and launch

```bash
git clone https://github.com/rfsants001/benchport.git
cd benchport
pnpm install --frozen-lockfile
pnpm tauri dev
```

The commands above also work in PowerShell. Run them **inside Ubuntu** for a WSLg build. For a checkout you already have, start in its root directory and run the last two commands. The desktop window is the normal app entry point.

### Test and build installers

```bash
pnpm build
pnpm audit
cargo fmt --all -- --check
cargo test --workspace --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
pnpm tauri build
```

Native installers are written under `target/release/bundle/`. Build on the target OS for its native package. The [CI workflow](.github/workflows/ci.yml) runs the [desktop interaction suite](tests/desktop.cjs) with a simulated Tauri bridge, Chromium and four viewport sizes. Run `BENCHPORT_FULL_UI=1 node tests/desktop.cjs` with Playwright and Chromium available to check all eight screens in both languages, five palettes, two modes and four viewport sizes.

## Repository structure

| Path | Contents |
| --- | --- |
| `crates/benchport-core/` | Headless Rust core, catalog, planner, supervisor and PTY |
| `src-tauri/` | Tauri IPC, window, tray and native integrations |
| `src/` | React and TypeScript desktop frontend |

## Contributing

Branch from `develop` and open a pull request back to `develop`. Use Conventional Commits in English, describe the behavior changed and list the checks you ran. Releases go through `release/<version>` into `main`. Use `hotfix/<name>` for urgent fixes.

## License

Benchport is released under the [MIT License](LICENSE). Bundled third-party assets, including Lucide icons and UI fonts, retain their respective licenses.
