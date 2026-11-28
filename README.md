# Benchport

*An open-source desktop app to catalog, run and privately preview your local projects — on Linux, Windows and macOS.*

Benchport is a workbench for the projects you develop on your own machine. It
remembers how each project starts, supervises the processes for you with a real
interactive terminal, shows true per-process status, and lets you open a running
project on your phone over your own private network — without deploying anything.

> **Status:** v1 in active development. The desktop shell, the process supervisor
> and the register → run → terminal → stop/restart path are implemented and
> covered by tests on Linux, Windows and macOS. Networking, private preview,
> remote desktop, VPN integrations and packaging are in progress. See
> [Feature status](#feature-status) for exactly what is implemented, what is
> validated on which OS, and what is still pending.

## A concrete example

You maintain a store. The **Storefront** (a Node front-end) talks to an
**Orders API** (Python). A bug only shows up on a phone, on mobile data.

With Benchport you:

1. Register both folders and mark the Orders API as a dependency of the Storefront.
2. Press **Start** on a saved session. Benchport starts the API, waits until its
   health check passes, then starts the front — in the right order.
3. Watch both in **Split**, each panel with its own scroll position and filter.
4. Share the checkout to an authorized phone over your VPN and change a test
   order from the same private address.
5. Stop the session. A service another session still uses stays alive.

The next day the same configuration is still there — one gesture to bring it all back.

## Why Benchport exists

Terminals and scripts are flexible but you pay for it every morning: remembering
commands, juggling terminals, figuring out which service failed, and reproducing
a bug on another device. Benchport reuses your existing commands and adds a
catalog, ordered startup, real observability and private, revocable access — so
reproducing a real problem stops being busywork.

## Feature status

Legend: **Implemented** = code + automated tests · **Built on** = compiles in CI
on that OS · **Interactive** = exercised by launching the GUI · **Pending** = not
yet built or not yet validated (needs that OS, a real VPN provider, or a phone).

| Capability | Implemented | Built on | Interactive | Notes |
| --- | --- | --- | --- | --- |
| Register a project folder (P01) | ✅ | Linux/Win/macOS | pending GUI launch | |
| Detect runnable commands, no scripts run on discovery (P02/P04) | ✅ | Linux/Win/macOS | pending GUI launch | package.json scripts + interactive shell |
| Start / stop / restart the correct process (P09) | ✅ | Linux/Win/macOS | pending GUI launch | ownership-checked, serialized per target |
| Interactive PTY terminal, streamed output (P11) | ✅ | Linux/Win/macOS | pending GUI launch | output capture asserted on Unix; Windows ConPTY text capture pending experiment |
| Dependency ordering + cycle rejection (P08) | ✅ | Linux/Win/macOS | n/a (core) | planner unit tests |
| Shared-service reuse across sessions (P08/P09) | ✅ (core) | Linux/Win/macOS | pending GUI | compatibility-key tests |
| Paper / Carbon themes (P19) | ✅ | — | pending GUI launch | |
| Search + groups + membership (P03) | ✅ | Linux/Win/macOS | pending GUI launch | search by name, create/delete groups, filter + toggle membership; subgroups/saved views pending |
| Named run profiles per project (P04) | ✅ | Linux/Win/macOS | pending GUI launch | save/list/start/delete; profile steps (P05) pending |
| Steps / build / readiness / ports (P05–P07) | partial (core) | — | — | P2 |
| Per-process CPU/RAM metrics (P06/P12) | ✅ | Linux/Win/macOS | pending GUI launch | live tree CPU/RAM/PID, ~1s; missing≠zero. CPU base/period doc + restart isolation pending |
| Catalog persistence across restart (P01/P20) | ✅ | Linux/Win/macOS | pending GUI launch | SQLite, schema-versioned; registered projects survive restart |
| History & recovery, output spool (P13/P20) | partial | — | — | catalog done; run history + spool are follow-ups |
| Tray / native app launch (P10) | pending | — | — | P2 |
| VPN: NetBird / ZeroTier / Headscale (P14) | pending | — | — | P3; only ZeroTier client present in dev env |
| Private web preview + handoff (P15/P16) | pending | — | — | P3 |
| Remote desktop + mobile client (P17) | pending | — | — | P3; capture per OS is an open experiment (D05) |
| Community recipes (P18) | pending | — | — | P3 |
| Installable packages per OS (P20/T14) | pending | — | — | P4 |

The full design, including the per-OS and per-provider capability matrix and
every requirement, is in the [SDD](docs/v1/SDD.md).

## Prerequisites

- **Rust** (stable) — <https://rustup.rs>
- **Node.js** 20+ and **pnpm** 9+
- **OS build dependencies for Tauri 2:**
  - **Linux (Fedora/Nobara):** `sudo dnf install -y webkit2gtk4.1-devel gtk3-devel libappindicator-gtk3-devel librsvg2-devel openssl-devel curl wget file patchelf @development-tools`
  - **Linux (Debian/Ubuntu):** `sudo apt install -y libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev build-essential curl wget file`
  - **Windows:** Microsoft Visual Studio C++ Build Tools and WebView2 (preinstalled on Windows 11).
  - **macOS:** Xcode Command Line Tools (`xcode-select --install`).
- See the official list: <https://tauri.app/start/prerequisites/>.

## Quick start

```bash
git clone https://github.com/rfsants001/benchport.git
cd benchport
pnpm install
pnpm tauri dev
```

This launches Benchport. Click **Add project folder**, pick a folder (any folder
with a `package.json`, or any folder at all), choose a command, and press
**Start**. You get a live, interactive terminal; **Stop** and **Restart** act on
that exact process.

## Developing, testing and packaging

```bash
# Run the headless core test suite (no display needed)
cargo test -p benchport-core

# Lint and format
cargo clippy -p benchport-core -- -D warnings
cargo fmt --all --check

# Type-check and build the frontend
pnpm build

# Run the app in development
pnpm tauri dev

# Produce installers for the current OS (.deb/.rpm/.AppImage, .msi/NSIS, .app/.dmg)
pnpm tauri build
```

CI runs the core tests, clippy and format checks and builds the desktop binary
on Linux, Windows and macOS for every pull request.

## VPN, permissions and stopping a share

- **VPN (planned, P14):** Benchport will use your own VPN client — NetBird,
  ZeroTier or Headscale — to reach your machine from another device. It reads the
  installed client's state; it never ships its own coordination server. Each
  provider keeps its own vocabulary and auth flow.
- **System permissions (planned, P17):** remote desktop asks for explicit screen
  capture and input consent per OS (ScreenCaptureKit on macOS, the xdg
  RemoteDesktop portal on Linux/Wayland, the platform API on Windows) and shows an
  indicator on the host while a remote session is open.
- **Stop sharing (planned, P15/P16):** removing a preview or revoking a grant
  closes the private access — including a connection that is already open and a
  copied URL — while the local process keeps running.

These flows are specified in the [SDD](docs/v1/SDD.md) (§6, §7) and will be
documented here with exact steps as they land.

## Repository structure

```
benchport/
├─ docs/v1/              Product package + SDD
│  ├─ SDD.md             Software Design Document (architecture, matrices, ADRs)
│  ├─ 01-brd.md … 09-design-system.md
│  └─ 07-handoff-claude.md
├─ crates/benchport-core/  Headless Rust core (catalog, planner, supervisor, PTY)
├─ src-tauri/            Tauri 2 desktop shell (IPC, window, tray) + icons
├─ src/                  React + TypeScript UI (themes, xterm terminal)
├─ Benchport-layouts-v1.pdf          Visual atlas (36 pages)
├─ Benchport-estudo-interativo.html  Interactive appearance study
└─ Benchport-abertura.mp4            ASCII opening reference
```

## Product notebook and design

- [Software Design Document](docs/v1/SDD.md) — architecture, domain, per-OS
  matrix, security, verification, D01–D10 decisions.
- [Functional / E2E review guide](docs/v1/FUNCTIONAL-REVIEW.md) — how to launch
  the app and drive every implemented flow end to end (FR-01…FR-22).
- [Design system](docs/v1/09-design-system.md) — components, icons, themes, ASCII intro.
- [Requirements package](docs/v1/README.md) — BRD, PRD, TRD, domain contracts,
  UX inventory, acceptance matrix, decisions.
- [Visual atlas](Benchport-layouts-v1.pdf) and [interactive study](Benchport-estudo-interativo.html).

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
