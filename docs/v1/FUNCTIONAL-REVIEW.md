# Benchport v1 — Functional / E2E Review Guide

**Audience:** a reviewer (e.g. Codex) who will **launch the desktop app and drive
it end to end**. The automated suite (`cargo test -p benchport-core`) and CI prove
the headless core and that the binary compiles on Linux/Windows/macOS; this guide
covers what only a running GUI can confirm.

**Golden rule (from the product package):** a click that merely navigates mockups
proves nothing — each check below must observe a **real host operation** (a real
process, real streamed output, a real row in the SQLite catalog). Record actual
results; do not infer a pass from the design.

---

## 1. Environment setup

```bash
# 1. System libraries for Tauri (Fedora/Nobara shown; see README for Debian/macOS/Windows)
sudo dnf install -y webkit2gtk4.1-devel gtk3-devel libappindicator-gtk3-devel \
  librsvg2-devel openssl-devel curl wget file patchelf @development-tools

# 2. Toolchains
# Rust: https://rustup.rs   Node 20+ and pnpm 9+

# 3. Clone + install + run
git clone https://github.com/rfsants001/benchport.git
cd benchport
pnpm install
cargo test -p benchport-core        # expect: all green (30+ tests)
pnpm tauri dev                       # launches the Benchport window
```

**Catalog location (to reset state between runs):** the SQLite DB lives under the
OS app-data dir for identifier `dev.benchport.app` (Linux:
`~/.local/share/dev.benchport.app/benchport.db` or `~/.config/...` depending on
the platform resolver). Delete `benchport.db` to start from an empty catalog.

## 2. Test fixtures to create first

Create a scratch workspace the checks below reference:

```bash
mkdir -p /tmp/bp-fixtures/storefront /tmp/bp-fixtures/"orders api" /tmp/bp-fixtures/tool
# A Node-style project with scripts (exercises command detection)
cat > /tmp/bp-fixtures/storefront/package.json <<'JSON'
{ "name": "storefront", "scripts": {
  "dev": "node -e \"setInterval(()=>console.log('storefront tick '+Date.now()),500)\"",
  "hello": "node -e \"console.log('hello from storefront')\""
} }
JSON
# A folder with a space + a long-running and a failing command available via shell
cat > /tmp/bp-fixtures/"orders api"/package.json <<'JSON'
{ "name": "orders-api", "scripts": {
  "serve": "node -e \"setInterval(()=>console.log('orders api up'),500)\"",
  "boom": "node -e \"process.exit(3)\""
} }
JSON
```

(The "orders api" folder name contains a space on purpose — see FR-12.)

---

## 3. E2E checks (implemented features)

Each row: drive the UI, observe the real effect. Fill **Result** (PASS/FAIL) and
**Notes** per OS. "A##" links to the acceptance case in `docs/v1/06-aceite.md`.

| ID | Flow (req) | Steps | Expected observable result | A## |
| --- | --- | --- | --- | --- |
| FR-01 | App launches (P19) | Run `pnpm tauri dev` | Window titled "Benchport" opens to the workspace; sidebar shows brand `[B] Benchport` and "Add project folder". | — |
| FR-02 | Theme toggle (P19) | Click **Carbon** then **Paper** | Whole UI recolors (Carbon dark `#222128`/copper; Paper light `#F8F1E2`/rust) with no flash of broken styles. | A19 |
| FR-03 | Register folder (P01) | **Add project folder** → pick `/tmp/bp-fixtures/storefront` | "storefront" appears in Projects and is auto-selected. | A01 |
| FR-04 | Persist catalog (P01/P20) | Register storefront, **close the window**, `pnpm tauri dev` again | "storefront" is still listed on relaunch (read from SQLite, not memory). | A20 |
| FR-05 | Detect commands, no exec (P02/P04) | Select storefront, open the command dropdown | Options include `npm run dev`, `npm run hello`, `Interactive shell`; **nothing runs** just by selecting. | A02 |
| FR-06 | Start + stream output (P11) | Choose `npm run dev`, click **Start** | A terminal appears and shows `storefront tick …` lines appearing ~2×/s in real time. State badge reads `running`. | A11 |
| FR-07 | Live metrics (P06/P12) | While `npm run dev` runs, watch the metrics line | Shows `CPU x% · RAM y MB · PID z` updating ~1×/s with a real PID and non-zero RAM (not "metrics unavailable"). | A12 |
| FR-08 | Interactive terminal (P11) | Start `Interactive shell`, type `echo hi` + Enter | `hi` is echoed by the real shell in the terminal. | A11 |
| FR-09 | Stop the correct process (P09) | With a run active, click **Stop …** | Output stops, badge becomes `stopped`, and the OS process is gone (`ps`/Task Manager shows it terminated). | A09 |
| FR-10 | Restart (P09) | Click **Restart** | A fresh process starts under the same tab; new output flows; a new PID in the metrics line. | A09 |
| FR-11 | Finite task completes | Start `npm run hello` | Prints `hello from storefront`, then the process ends on its own (no error state). | A05 |
| FR-12 | Path with spaces (T02) | Register `/tmp/bp-fixtures/orders api`, start `npm run serve` | Runs correctly despite the space in the path; output `orders api up` streams. | A04 |
| FR-13 | Save a profile (P04) | Select storefront, choose `npm run dev`, **Save as profile**, name it "Develop" | "Develop" appears under **Saved profiles**. | — |
| FR-14 | Profiles persist + start (P04) | Relaunch app, select storefront, click ▶ **Develop** | Profile survived restart; clicking it starts the same command with streamed output. | — |
| FR-15 | Delete profile (P04) | Click the trash icon on "Develop" | Profile disappears and does not return after relaunch. | — |
| FR-16 | Create group (P03) | Click **+ Group**, name it "Aurora Store" | "Aurora Store" chip appears; "All" + the new chip are shown. | A03 |
| FR-17 | Group membership (P03) | Select storefront, tick "Aurora Store" under "Groups of storefront" | Membership is checked; persists after relaunch. | A03 |
| FR-18 | Filter by group (P03) | Click the "Aurora Store" chip | Project list shows only members; "All" restores the full list. | A03 |
| FR-19 | Search (P03) | Type part of a name in the search box | List filters to matching projects live. | — |
| FR-20 | Delete group keeps projects (P03/A03) | Delete the "Aurora Store" chip (×) | Chip gone; **projects remain** in the catalog and library. | A03 |
| FR-21 | Remove project keeps files (P01/A01) | Click trash on a project | It leaves the catalog; the folder on disk is untouched (`ls` still shows it). | A01 |
| FR-22 | Stop vs stopped is safe (P09) | Click **Stop** again after a run already stopped | No crash/error; remains `stopped`. | A09 |

## 4. Record results

For each ID above, per OS you can run (Linux / Windows / macOS), capture:
`OS · build (git SHA) · Result · evidence (screenshot or terminal excerpt) · notes`.
A short Markdown table or a PR comment is fine. Attach at least one screenshot of
FR-06 (streaming) and FR-07 (metrics).

## 5. Explicitly NOT in scope for this review (not yet implemented)

Do **not** test these as if present — they are designed in the SDD but not built
yet, and the UI has no entry point for them:

- ASCII opening animation and reduced-motion (P19) — only the Paper/Carbon themes exist.
- Build/prep **steps**, readiness/`Ready` state, port detection (P05–P07).
- Workspace **tabs** and **Split** view, combined output, history/compare (P11–P13 UI).
- `Locate folder` repair **button** (the backend command exists; no UI button yet).
- Native app launch, tray / minimize-to-tray (P10).
- VPN providers (P14), private preview + QR (P15), temporary handoff (P16),
  remote desktop + mobile client (P17), community recipes (P18).

## 6. Cannot be validated on a single dev machine (needs infra/devices)

Flag these as **blocked**, not failed, with what is missing:

- Cross-OS behavior on the two OSes you are not running (process-tree kill, tray).
- Real VPN providers (NetBird / ZeroTier / Headscale) and peer visibility (A14).
- A second physical phone/device for private preview and handoff expiry/revoke (A15–A16).
- Remote-desktop screen capture + input consent per OS (A17, SDD D05).

---

**Where to file findings:** open issues or a PR comment on
`github.com/rfsants001/benchport`, referencing the FR id and the A## case. Bugs
found here feed the next implementation cycle.
