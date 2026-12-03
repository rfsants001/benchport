# Benchport

![Benchport ASCII workstation opening in the Carbon theme](src/assets/opening-carbon.png)

**A desktop workbench for local development.** Register projects, save their commands, and run them in an interactive terminal. Use Split to follow several services at once, then open Runs to inspect previous attempts.

[Download](#download) · [Run from source](#run-from-source) · [Windows and WSL](#windows-and-wsl) · [Screenshots](#screenshots)

> **Project status:** v1 is in development. The Linux desktop app has been tested on Ubuntu under WSLg with a real PTY. The current Windows and macOS builds still need native validation. Private web previews have local automated tests. Phone-over-VPN validation and remote desktop remain open.

## Download

Check [GitHub Releases](https://github.com/rfsants001/benchport/releases) for published installers. The repository currently has no published releases. To try the app today, use a test package you received directly or [build it from source](#run-from-source).

| Where you want to run Benchport | Package to look for |
| --- | --- |
| Native Windows | `.msi` or the Windows setup `.exe` |
| macOS | `.dmg` for your CPU architecture |
| Debian, Ubuntu or Ubuntu in WSLg | `.deb` for your CPU architecture |
| Fedora or other Linux distributions | `.rpm` or `.AppImage`, when available |

If you already have a Debian test package, open an Ubuntu terminal in the download directory and run:

```bash
sudo apt install ./benchport-0.1.0-desktop-test-amd64.deb
benchport
```

Replace the filename with the package you downloaded. On WSL, run these commands **inside Ubuntu**. The window opens through WSLg, and your projects run in that Linux distribution.

Maintainers can run **Desktop installers** under [GitHub Actions](https://github.com/rfsants001/benchport/actions) when the [installer workflow](.github/workflows/installers.yml) is present on the default branch. Download the platform artifact from the completed run and extract it. Workflow artifacts are test builds. Release assets are published separately.

## Windows and WSL

| What you want to do | How it works today |
| --- | --- |
| Run Windows tools from the native Windows app | Build Benchport for Windows and register a Windows project folder. Commands use Windows tools and paths. |
| Run Linux tools for a project inside WSL | Run the **Linux build inside the same WSL 2 distribution** as the project. WSLg displays the window on your Windows desktop. |
| Manage Linux projects from the native Windows app | Automatic WSL detection and a distro-aware runner are planned. Opening a `\\wsl.localhost\…` folder by itself does not select a Linux runtime. |

In **PowerShell**, check your installed distributions and WSL version:

```powershell
wsl --list --verbose
```

If you need Ubuntu with GUI support, follow Microsoft's [WSL installation guide](https://learn.microsoft.com/en-us/windows/wsl/install) and [WSLg setup guide](https://learn.microsoft.com/en-us/windows/wsl/tutorials/gui-apps). Then open the Ubuntu shell:

```powershell
wsl --distribution Ubuntu
```

From that shell, install the Linux dependencies and follow the source setup below. Keep the checkout under the Linux home directory, for example `~/dev/benchport`, and use the Linux project path when adding a folder. The planned Windows integration will discover installed distributions, let you select the runtime per profile, and keep process ownership inside the chosen distribution.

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

1. Choose **Add folder** and select a local project.
2. Review a detected command or open **Custom command** to enter an executable, arguments and working directory.
3. Press **Start**. Open **Workspace** for live output and controls. Start a second project to enable **Split** at desktop widths.
4. Open **Runs** to review a finished attempt, or **Sessions** to save a set of profiles and configure dependencies.

### Test and build installers

```bash
cargo test -p benchport-core --locked
cargo test --workspace --locked
cargo fmt --all -- --check
pnpm build
pnpm tauri build
```

The core suite runs without a desktop environment. The workspace suite and installer build require the platform dependencies above. The Tauri build writes packages under `target/release/bundle/`. Build on the target operating system for a native package.

## Screenshots

These captures show the desktop frontend with sample projects and run output.

| Projects | Workspace in Split |
| --- | --- |
| ![Project catalog and selected run command](.github/images/projects.png) | ![Two process terminals side by side in the Carbon theme](.github/images/workspace-split.png) |

**Runs** shows recorded output, exit status and the command used.

![Run history with a completed test and its recorded output](.github/images/runs.png)

[Visual atlas](Benchport-layouts-v1.pdf) · [ASCII opening video](Benchport-abertura.mp4)

## Current scope

- **Projects and sessions** cover folder and executable registration, read-only manifest discovery, groups, saved views, profile preparation and dependency ordering.
- **Execution** includes interactive PTYs, Tabs and Split, combined output, readiness checks, CPU/RAM samples and local run history.
- **Network** reads the installed VPN client. Temporary HTTP previews use observed peer IPs, a QR code and revocable access. The current ZeroTier adapter can show membership and peer identifiers. ZeroTier preview access still requires a provider-backed peer-to-IP mapping. Client permission prompts, real phone tests and remote desktop are still open.
- **Appearance** includes Paper, Carbon, system theme, custom accents and a skippable ASCII opening with a static reduced-motion mode.

## Repository structure

| Path | Contents |
| --- | --- |
| `crates/benchport-core/` | Headless Rust core, catalog, planner, supervisor and PTY |
| `src-tauri/` | Tauri IPC, window, tray and native integrations |
| `src/` | React and TypeScript desktop frontend |

## Contributing

Benchport uses **Spec-Driven Development**: design in the SDD, then implement in
verifiable increments.

- **Git Flow:** `main` is stable, `develop` integrates. Branch `feature/<name>`
  off `develop` and open a PR back to `develop`. Releases go through
  `release/<version>` into `main` with a tag; urgent fixes use `hotfix/<name>`.
- **Conventional Commits** in English, small and coherent — e.g.
  `feat(runner): stream local process output to the terminal`.
- PRs describe the behavior delivered, the requirement IDs touched, and the tests
  run. CI must be green on all three OSes.

## License

Benchport is released under the [MIT License](LICENSE).

Bundled third-party assets are redistributed under their own licenses: Lucide
icons (ISC) and the UI fonts (Liberation, Noto Sans, Inter, Adwaita Mono). A full
redistribution inventory is maintained as the packaging work lands (D08, SDD §9).
