// Exercises the compiled frontend with a synthetic desktop bridge.
// No user profiles, applications, credentials or network connections are used.
const { chromium } = require("playwright");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const assert = require("node:assert/strict");

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.BENCHPORT_TEST_BROWSER,
    args: ["--disable-gpu"],
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1450, height: 920 },
      locale: "en-US",
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(9000);
    page.on("dialog", (d) => d.accept());
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const contentTypes = {
      ".html": "text/html",
      ".js": "application/javascript",
      ".css": "text/css",
      ".png": "image/png",
      ".mp4": "video/mp4",
    };
    await page.route("https://benchport.test/**", async (route) => {
      const url = new URL(route.request().url());
      const file = url.pathname === "/" ? "/index.html" : url.pathname;
      await route.fulfill({
        body: await readFile(path.join(__dirname, "../dist", file)),
        contentType: contentTypes[path.extname(file)],
      });
    });
    await page.addInitScript((version) => {
      const calls = (window.benchportCalls = []);
      const runs = new Map();
      const createdProfiles = [];
      let launches = 0;
      const resources = new Map();
      const callbacks = new Map();
      const listeners = new Map();
      let serial = 0;
      const projects = ["Storefront", "Orders API"].map((name, i) => ({
        id: String(i),
        name,
        local_ref: "/dev/" + name,
        origin_kind: "folder",
        icon: null,
      }));
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        transformCallback(fn) {
          callbacks.set(++serial, fn);
          return serial;
        },
        async invoke(name, args = {}) {
          calls.push([name, args]);
          if (name === "history_options" || name === "close_run") return;
          if (name === "set_language") return;
          if (name === "monitor_snapshot")
            return [
              {
                source: "run:run-1",
                guest: null,
                roots: [53],
                readings: [
                  { pid: 53, cpu: 13, bytes: 10485760 },
                  { pid: 99, cpu: 7, bytes: 10485760 },
                ],
              },
              {
                source: "run:run-2",
                guest: window.guestTest ? "Ubuntu" : null,
                roots: [99],
                readings: [{ pid: 99, cpu: 7, bytes: 10485760 }],
              },
              ...[...resources.values()]
                .filter((r) => r.kind === "window")
                .map((r) => ({
                  source: r.source,
                  guest: null,
                  roots: [99],
                  readings: [{ pid: 99, cpu: 7, bytes: 10485760 }],
                })),
            ];
          if (name === "app_version") return "Benchport " + version;
          if (name === "session_checks") return {};
          if (name === "list_groups")
            return [
              { id: "g1", name: "Team", parent: null },
              { id: "child", name: "Product", parent: "g1" },
            ];
          if (name === "all_memberships") return { 0: ["child"], 1: [] };
          if (name === "plugin:dialog|open" && args.options?.directory && !args.options.multiple) return "/dev/Worker";
          if (name === "plugin:dialog|open") return ["/apps/Design.exe", "/apps/Design.exe", "/apps/Writer.exe"];
          if (name === "add_project") {
            const item = {
              id: String(projects.length),
              name: args.name,
              origin_kind: args.originKind,
              local_ref: args.path,
              icon: null,
            };
            projects.push(item);
            return item;
          }
          if (name === "save_profile") {
            if (window.failProfileSave) throw Error("Profile save failed");
            const { projectId, secretEnv, ...fields } = args;
            const profile = { ...fields, project_id: projectId, id: "new-" + createdProfiles.length, revision: 1 };
            createdProfiles.push(profile);
            return profile;
          }
          if (name === "save_work_session")
            return {
              ...args,
              id: args.id ?? "draft",
              profiles: args.items.filter((item) => item.kind === "run_profile").map((item) => item.value),
            };
          if (name === "catalog_profiles")
            return (await Promise.all(projects.map((p) => this.invoke("list_profiles", { projectId: p.id })))).flat();
          if (name === "recipe_requirements") return [];
          if (name === "list_archived") return [];
          if (name === "cancel_preparation" || name === "set_archived") return;
          if (name === "cleanup_credentials" || name === "count_credentials") return 0;
          if (name === "begin_session") return "launch-" + ++launches;
          if (name === "end_session") {
            for (const [key, row] of resources) if (row.launchId === args.launchId) resources.delete(key);
            return;
          }
          if (name === "open_session_item") {
            const kind = args.itemId === "d" ? "link" : args.itemId === "e" ? "window" : "external";
            const row = { ...args, kind, source: kind === "window" ? "owned:" + args.launchId : null };
            resources.set(args.launchId + "/" + args.itemId, row);
            return row;
          }
          if (name === "session_resources") return [...resources.values()];
          if (name === "control_session_item") {
            const key = args.launchId + "/" + args.itemId;
            const row = resources.get(key);
            if (args.action === "detach") resources.delete(key);
            if (args.action === "close") {
              if (window.failClose && row.kind === "window") throw Error("Unsaved work");
              if (!["link", "window"].includes(row.kind)) throw Error("Wrong close target");
              row.kind = "closed";
            }
            return;
          }
          if (name === "remove_project") return;
          if (name === "prepare_profile") {
            await new Promise((r) => setTimeout(r, 600));
            return;
          }
          if (name === "list_previews") {
            if (window.fail) throw Error("Test list failure");
            if (window.fail === false) window.fail = true;
            if (window.fail === undefined) return [];
            return [
              {
                id: "x",
                peer: "Device XYZ",
                expires_ms: Date.now() + 180000,
                qr_svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
                url: "https://example.org/preview",
              },
            ];
          }
          if (name === "list_sessions")
            return [
              {
                name: "Studio",
                category: "development",
                id: "s1",
                items: [
                  { id: "a", kind: "run_profile", label: "Local dev", value: "p1" },
                  { id: "b", kind: "url", label: "QA link", value: "https://example.org/preview" },
                  { id: "c", kind: "run_profile", label: "Service", value: "p2" },
                  { id: "d", kind: "url", label: "Preview", value: "https://example.org/app", managed: true },
                  { id: "e", kind: "installed_app", label: "Editor", value: "local-app" },
                ],
                profiles: ["p1"],
              },
            ];
          if (name === "list_profiles") {
            const created = createdProfiles.filter((p) => p.project_id === args.projectId);
            if (!["0", "1"].includes(args.projectId)) return created;
            return args.projectId === "0"
              ? [
                  {
                    id: "p1",
                    revision: 1,
                    project_id: "0",
                    name: "Dev",
                    dir: "/dev/Storefront",
                    command: "npm",
                    args: ["run", "dev"],
                    readiness: null,
                    steps: [{ command: "node", args: ["--version"], condition: "always", required: false }],
                    env: {},
                  },
                  ...created,
                ]
              : [
                  {
                    id: "p2",
                    revision: 1,
                    project_id: "1",
                    name: "Local",
                    dir: "/dev/Orders API",
                    command: "npm",
                    args: [],
                    steps: [{ command: "node", args: [], condition: "always", required: false }],
                    env: {},
                  },
                  ...created,
                ];
          }
          if (name === "launch_order") return args.profiles.map((profile) => ({ profile, waits_on: [] }));
          if (["dependencies", "list_previews", "list_networks"].includes(name)) return [];
          if (name === "vpn_status") {
            if (window.vpnDown) throw Error("Test connection failure");
            return { availability: "Client available", host_status: "Connected", networks: [], peers: [] };
          }
          if (name === "list_projects") return projects;
          if (name === "list_attempts")
            return [
              {
                id: "089f2a48-b618-423a-864c-fd72c34ac324",
                project_id: "0",
                project: "Storefront",
                profile: "Test",
                command: "npm",
                directory: "/home/demo/storefront",
                started_ms: Date.now(),
                status: "completed",
                exit_code: 0,
                truncated: false,
              },
              {
                id: "995ab970-1709-4831-9400-60fde28ae6bf",
                project_id: "1",
                project: "Orders API",
                profile: "Test",
                command: "uv",
                directory: "/home/demo/orders-api",
                started_ms: Date.now() - 3600000,
                status: "failed",
                exit_code: 1,
                truncated: false,
              },
            ];
          if (name === "attempt_output")
            return "npm test\n\n✓ checkout calculates taxes\n✓ preserves the cart on refresh\n\n2 passed";
          if (name === "run_readiness") return null;
          if (["list_groups", "list_profiles", "project_groups"].includes(name)) return [];
          if (name === "detect_commands")
            return [
              { label: "Develop", command: "dev", args: [] },
              { label: "npm run build", command: "npm", args: ["run", "build"] },
            ];
          if (name === "start_run") {
            const id = "run-" + (runs.size + 1);
            runs.set(id, { state: "running" });
            return id;
          }
          if (name === "run_state") return runs.get(args.runId);
          if (name === "sample_run") return { available: true, cpu_percent: 4, mem_bytes: 262144000, pid: 45 };
          if (name === "replay_output")
            return [
              [
                {
                  seq: 1,
                  timestamp_ms: Date.now(),
                  combined: true,
                  text:
                    args.runId === "run-1"
                      ? "$ npm run dev\r\n  VITE  ready\r\n  Local: http://localhost:5173\r\n  GET /checkout 200\r\n  GET /api/orders 200\r\n"
                      : "$ uv run uvicorn app:api\r\n  Application startup complete.\r\n  Uvicorn running on http://127.0.0.1:8000\r\n  GET /health 200\r\n  GET /api/orders 200\r\n",
                },
              ],
              false,
            ];
          if (name === "stop_run") {
            runs.set(args.runId, { state: "stopped" });
            return;
          }
          if (name === "restart_run") {
            runs.set(args.runId, { state: "running" });
            return;
          }
          if (name === "plugin:event|listen") {
            listeners.set(++serial, args.handler);
            return serial;
          }
          if (name === "plugin:event|unlisten") {
            listeners.delete(args.eventId);
            return;
          }
          if (["resize_run", "send_input"].includes(name)) return;
          throw new Error("Unmocked IPC " + name);
        },
      };
    }, require("../package.json").version);
    await page.goto("https://benchport.test/");
    await page.locator(".tour-art pre").waitFor();
    const tour = page.locator(".opening");
    const shapes = new Set();
    for (let i = 0; i < 4; i++) {
      if (i) await tour.getByRole("button", { name: "Next", exact: true }).click();
      await page.waitForFunction(
        (i) => document.querySelector(".tour-progress span")?.textContent.includes("0" + (i + 1) + " /"),
        i,
      );
      const pre = page.locator(".tour-art pre");
      const first = await pre.textContent();
      shapes.add(first);
      await page.waitForTimeout(100);
      assert.equal(await pre.textContent(), first);
    }
    assert.equal(shapes.size, 4);
    await tour.getByRole("button", { name: "Back", exact: true }).click();
    await tour.getByRole("combobox").selectOption("pt-BR");
    await tour.getByText("Abrir monitor").waitFor();
    await tour.getByRole("combobox").selectOption("en");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const art = page.locator(".tour-art pre");
    const before = await art.textContent();
    await page.waitForFunction((frame) => document.querySelector(".tour-art pre").textContent !== frame, before);
    await tour.getByRole("button", { name: "Pause animation" }).click();
    const frozen = await art.textContent();
    await page.waitForTimeout(220);
    assert.equal(await art.textContent(), frozen);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.keyboard.press("Escape");

    const btn = (name) => page.getByRole("button", { name, exact: true });
    const click = (name) => btn(name).click();
    const calls = () => page.evaluate(() => window.benchportCalls);
    async function go(name) {
      if (!(await btn(name).isVisible())) await click("☰ Menu");
      await click(name);
    }
    try {
      await page.getByRole("heading", { name: "Sessions", exact: true }).waitFor();
      await go("Library");
      await click("Remove Storefront from catalog");
      await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
      assert.equal((await calls()).filter(([name]) => name === "remove_project").length, 0);
      await page
        .getByRole("button", { name: /^Storefront/ })
        .first()
        .click();
      await page.getByLabel(/Skip optional/).check();
      await go("Sessions");
      await click("Create session");
      await page.getByLabel("Session name").fill("My draft");
      await page.getByLabel("Session category").fill("video");
      await click("+ media");
      await click("Cancel");
      await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
      assert.equal(await page.getByLabel("Session name").inputValue(), "My draft");
      await click("Cancel");
      await click("Discard");
      await click("Open session");
      await click("Open all");
      await page.getByText(/Preparing Dev/).waitFor();
      await click("Cancel launch");
      await btn("Dismiss").waitFor();
      const results = (await calls()).filter(([n]) =>
        ["start_run", "open_session_item", "prepare_profile", "cancel_preparation"].includes(n),
      );
      assert.equal(results[0][1].skipOptional, false);
      assert.equal(results.filter(([n]) => ["start_run", "open_session_item"].includes(n)).length, 0);
      await click("Dismiss");
      async function stopSession() {
        await click("Stop session");
        await page.getByRole("dialog").getByRole("button", { name: "Stop session", exact: true }).click();
      }
      await stopSession();
      await click("Open session");
      await click("Open all");
      await page.waitForFunction(() => window.benchportCalls.filter(([n]) => n === "start_run").length === 2);
      await page.locator(".live-overview .run-plot.cpu strong").getByText("20.0%").waitFor();
      await page.locator(".live-overview .run-plot.ram strong").getByText("20 MiB").waitFor();
      await page
        .locator(".live-item")
        .filter({ hasText: "Local dev" })
        .getByRole("button", { name: "View terminal" })
        .click();
      await click("Back to session");
      await btn("All sessions").waitFor();
      await page.locator(".live-item").filter({ hasText: "Editor" }).getByText("10 MiB").waitFor();
      await page.evaluate(() => {
        window.guestTest = true;
      });
      await page.locator(".live-overview h3").filter({ hasText: "WSL" }).waitFor();
      assert.equal(await page.locator(".live-overview .run-plot.cpu strong").last().textContent(), "7.0%");
      await page.evaluate(() => {
        window.guestTest = false;
      });
      for (const width of [740, 426, 1200]) {
        await page.setViewportSize({ width, height: 680 });
        assert.ok(await page.locator("main.main").evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
      }
      await page.setViewportSize({ width: 1450, height: 920 });
      await click("Close link");
      await page.locator(".live-item").filter({ hasText: "Preview" }).getByText("Closed", { exact: true }).waitFor();
      await page.locator(".live-item").filter({ hasText: "Preview" }).getByRole("button", { name: "Reopen" }).click();
      await click("All sessions");
      if (process.env.BENCHPORT_FULL_UI === "1") {
        const checks = [];
        const navigate = async (index) => {
          // The normal suite covers the drawer. Use each nav destination directly
          // here to isolate layout changes from menu open/close timing.
          await page
            .locator("nav.nav button")
            .nth(index)
            .evaluate((button) => button.click());
          await page.waitForTimeout(45);
        };
        for (const locale of ["en", "pt-BR"])
          for (const mode of ["Dark", "Light"])
            for (const family of ["Classic", "Phosphor", "Lagoon", "Orchid", "Arcade"]) {
              await page.setViewportSize({ width: 1200, height: 800 });
              await navigate(7);
              await page.locator(".page .language-picker select").selectOption(locale);
              await click(locale === "en" ? mode : mode === "Dark" ? "Escuro" : "Claro");
              await page.locator("button.theme-chip").filter({ hasText: family }).click();
              const contrast = await page.evaluate(() => {
                const style = getComputedStyle(document.documentElement);
                const luminance = (name) => {
                  const hex = style.getPropertyValue(name).trim();
                  const [r, g, b] = [1, 3, 5]
                    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
                    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
                  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
                };
                const bg = luminance("--surface");
                return Math.min(
                  ...["--accent", "--text", "--text-2", "--success", "--danger"].map((name) => {
                    const x = luminance(name);
                    return (Math.max(x, bg) + 0.05) / (Math.min(x, bg) + 0.05);
                  }),
                );
              });
              assert.ok(contrast >= 4.5, family + " " + mode + " " + contrast);
              for (const [width, height] of [
                [1200, 800],
                [900, 600],
                [640, 480],
                [426, 320],
              ]) {
                await page.setViewportSize({ width, height });
                for (let i = 0; i < 8; i++) {
                  await navigate(i);
                  const result = await page.evaluate(() => {
                    const main = document.querySelector("main.main"),
                      active = document.querySelector(".page:not([hidden])");
                    return {
                      title: active?.querySelector("h1")?.textContent,
                      dx: main.scrollWidth - main.clientWidth,
                      clipped: [...active.querySelectorAll("button:not(.project-link), label, th")]
                        .filter((node) => node.offsetWidth && node.scrollWidth > node.clientWidth + 4)
                        .map((node) => node.tagName),
                    };
                  });
                  checks.push(result);
                  assert.ok(
                    result.title && result.dx <= 1 && !result.clipped.length,
                    JSON.stringify({ locale, mode, family, width, result }),
                  );
                }
              }
            }
        await page.setViewportSize({ width: 1450, height: 920 });
        await page.locator(".page .language-picker select").selectOption("en");
        await page.locator("button.theme-chip").filter({ hasText: "Classic" }).click();
        await click("Dark");
        console.log(checks.length + " layout checks and theme contrast passed");
      }
      await go("Monitor");
      await page.locator(".monitor .run-plot.cpu strong").getByText("20.0%").waitFor();
      await page.locator(".monitor .run-plot.ram strong").getByText("20 MiB").waitFor();
      await page.locator(".monitor select").selectOption("session:launch-2");
      await page.locator(".monitor .run-plot.cpu strong").getByText("20.0%").waitFor();
      await page.locator(".monitor select").selectOption("group:g1");
      await page
        .locator(".process-list tbody")
        .getByText(/Storefront/)
        .waitFor();
      assert.equal(await page.locator(".process-list tbody tr").count(), 1);
      await click("Pause sampling");
      const count = (await calls()).filter(([n]) => n === "monitor_snapshot").length;
      await page.waitForTimeout(1160);
      assert.equal((await calls()).filter(([n]) => n === "monitor_snapshot").length, count);
      await click("Resume sampling");
      await go("Sessions");
      await click("Open session");
      await page.getByRole("dialog").getByRole("button", { name: "View session" }).click();
      await click("All sessions");
      await click("Open session");
      await click("Open another instance");
      await page
        .locator(".live-item")
        .filter({ hasText: "Local dev" })
        .getByText(/Shared/)
        .waitFor();
      assert.equal((await calls()).filter(([n]) => n === "start_run").length, 2);
      await stopSession();
      await btn("View session").waitFor();
      assert.equal((await calls()).filter(([n]) => n === "stop_run").length, 0);
      await click("View session");
      const server = page.locator(".live-item").filter({ hasText: "Local dev" });
      await server.getByRole("button", { name: "Stop", exact: true }).click();
      await server.getByText(/Stopped/).waitFor();
      await server.getByRole("button", { name: "Restart" }).click();
      await server.getByRole("button", { name: "Stop", exact: true }).waitFor();
      await page.evaluate(() => {
        window.failClose = true;
      });
      await stopSession();
      await btn("Dismiss").waitFor();
      await click("Dismiss");
      await btn("Close window").waitFor();
      await page.evaluate(() => {
        window.failClose = false;
      });
      await stopSession();
      await btn("Create session").waitFor();
      assert.equal(await btn("Stop session").count(), 0);
      const controls = (await calls()).filter(([n]) => n === "control_session_item").map(([, a]) => a);
      assert.ok(!controls.some((a) => a.action === "close" && a.itemId === "b"));
      assert.equal(
        controls.filter((a) => a.launchId === "launch-2" && a.itemId === "d" && a.action === "close").length,
        2,
      );
      assert.equal((await calls()).filter(([n]) => n === "stop_run").length, 3);
      await page
        .locator(".session-card li")
        .filter({ hasText: "QA link" })
        .getByRole("button", { name: "Open item" })
        .click();
      await page.locator(".live-item").filter({ hasText: "QA link" }).getByRole("button", { name: "Detach" }).waitFor();
      await stopSession();
      await btn("Create session").waitFor();
      await page.locator(".live-recent summary").first().click();
      assert.ok((await page.locator(".live-recent details").count()) >= 3);
      console.log(
        "Independent launches, item actions, shared runs, partial stop retry and external-only sessions passed",
      );
      await page.evaluate(() => (window.fail = false));
      await go("Network");
      await page.getByText("Active grant").waitFor();
      await page.getByText("Client available", { exact: true }).waitFor();
      await page.evaluate(() => (window.vpnDown = true));
      await click("Refresh");
      await page.getByText("Client status unknown").waitFor();
      assert.equal(await btn("Connect").isDisabled(), true);
      await page.evaluate(() => (window.vpnDown = false));
      await click("Refresh");
      await page.getByText("Client available", { exact: true }).waitFor();
      await page.getByText(/Could not refresh/).waitFor();
      assert.equal(await btn("Revoke access").count(), 1);
      await go("Preferences");
      await page.getByLabel("Mask path fields and private previews").check();
      await go("Network");
      await page.getByText("Private preview hidden while presenting.").waitFor();
      assert.equal(await page.getByLabel("Private preview link").count(), 0);
      await go("Sessions");
      await click("Open session");
      assert.equal(await btn("Open all").isDisabled(), true);
      await click("Reveal details for review");
      assert.equal(await btn("Open all").isEnabled(), true);
      await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
      await go("Preferences");
      await page.getByLabel("Mask path fields and private previews").uncheck();
      await page.keyboard.press("Control+k");
      await page.locator("dialog.palette input:focus").waitFor();
      await page.keyboard.type("History");
      await page.keyboard.press("Enter");
      await page.getByRole("heading", { name: "History" }).waitFor();
      console.log("Cancel, draft, remove, shared runs, stale grants and quick switch passed");
      const overflow = [];
      for (const theme of ["Dark", "Light"]) {
        await go("Preferences");
        await click(theme);
        for (const [width, height] of [
          [1200, 800],
          [900, 600],
          [640, 480],
          [426, 320],
        ]) {
          await page.setViewportSize({ width, height });
          for (const name of [
            "Library",
            "Workspace",
            "Monitor",
            "History",
            "Sessions",
            "Recipes",
            "Network",
            "Preferences",
          ]) {
            await go(name);
            if (name === "Sessions") {
              await click("Create session");
              await page.getByLabel("Session category").fill("design");
              await click("Add item");
            }
            await page.waitForTimeout(65);
            const dx = await page.locator("main.main").evaluate((e) => e.scrollWidth - e.clientWidth);
            if (dx > 1) overflow.push({ name, theme, width, dx });
            if (name === "Sessions") {
              await click("Cancel");
              await click("Discard");
            }
          }
        }
      }
      assert.deepEqual(overflow, []);
      assert.deepEqual(errors, []);
      console.log("8 screens × 4 sizes × 2 modes passed");

      // Observe real CSS and layout effects, independent of machine or frame rate.
      const motionOff = () =>
        page.evaluate(
          () =>
            document.documentElement.dataset.reduceMotion === "true" &&
            document
              .getAnimations()
              .every((effect) => effect.id !== "benchport-layout" && !effect.animationName?.startsWith("bp-")) &&
            getComputedStyle(document.querySelector(".page:not([hidden]) .page-head")).animationName === "none",
        );
      assert.equal(await motionOff(), true);
      await page.setViewportSize({ width: 1200, height: 800 });
      await page.evaluate(() => {
        window.motionEvents = [];
        document.addEventListener("animationstart", (e) => window.motionEvents.push(e.animationName));
        const animate = Element.prototype.animate;
        Element.prototype.animate = function (frames, options) {
          if (options?.id === "benchport-layout")
            window.motionEvents.push(this.classList.contains("route-marker") ? "nav" : "move");
          return animate.call(this, frames, options);
        };
      });
      const seen = (name) => page.waitForFunction((n) => window.motionEvents.includes(n), name);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.waitForFunction(() => document.documentElement.dataset.reduceMotion === "false");
      await go("Sessions");
      await seen("bp-heading");
      await seen("bp-scan");
      await seen("nav");
      await click("Create session");
      await page.getByLabel("Session category").fill("video");
      await click("+ media");
      await click("+ review");
      await page.locator(".session-editor").scrollIntoViewIfNeeded();
      await btn("Move up").last().click();
      await seen("move");
      assert.equal(await page.getByLabel("Item name").first().inputValue(), "review");
      await click("Cancel");
      await seen("bp-dialog");
      await click("Discard");
      await go("Library");
      await click("Grid");
      assert.equal(await page.locator(".project-grid li").count(), 2);
      await go("Workspace");
      await click("Split");
      await seen("bp-split");
      await seen("bp-scope");
      const terminals = await page.locator(".terminal-host .xterm").elementHandles();
      assert.equal(terminals.length, 2);
      await click("Session output");
      await click("Tabs");
      await go("Preferences");
      await page.getByLabel("Reduce motion").check();
      await go("Workspace");
      assert.equal(await motionOff(), true);
      for (const term of terminals) assert.ok(await term.evaluate((element) => element.isConnected));
      await go("Preferences");
      await page.getByLabel("Reduce motion").uncheck();
      await go("Library");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.waitForFunction(() => document.documentElement.dataset.reduceMotion === "true");
      assert.equal(await motionOff(), true);
      assert.deepEqual(errors, []);
      console.log("Motion, reorder, terminal continuity and both reduced-motion overrides passed");
      await go("Library");
      await page.locator(".add-menu summary").click();
      await click("Add multiple apps");
      await page.getByText(/Added 2 · Skipped 1 · Errors 0/).waitFor();
      assert.equal((await calls()).filter(([name]) => name === "add_project").length, 2);
      await go("Sessions");
      const launches = async () =>
        (await calls()).filter(([name]) => ["start_run", "open_session_item", "prepare_profile"].includes(name)).length;
      const beforeProfiles = await launches();
      const profileDialog = page.getByRole("dialog", { name: "New run profile" });
      const projectChoice = profileDialog.getByRole("combobox", { name: "Project", exact: true });
      await click("New run profile");
      await projectChoice.selectOption("0");
      await profileDialog.getByLabel("Profile name").waitFor();
      assert.equal(await profileDialog.getByLabel("Executable").inputValue(), "dev");
      const directory = profileDialog.getByLabel("Working directory");
      assert.equal(await directory.inputValue(), "/dev/Storefront");
      assert.deepEqual(await profileDialog.getByLabel("Discovered command").locator("option").allTextContents(), [
        "Develop · dev",
        "npm run build",
        "Custom command",
      ]);
      assert.equal(await projectChoice.locator("option:checked").innerText(), "Storefront");
      const wslPath = String.raw`\\wsl.localhost\Ubuntu\home\developer\dev\storefront`;
      await directory.fill(wslPath);
      assert.ok(await directory.evaluate((input) => input.scrollWidth <= input.clientWidth + 1));
      await directory.fill("/dev/Storefront");
      await profileDialog.getByLabel("Profile name").fill("Storefront dev");
      await click("Save profile");
      await page.getByRole("status").filter({ hasText: "Profile saved in the Library" }).waitFor();
      await go("Library");
      await page.locator(".library-controls select").selectOption("folder");
      await page
        .getByRole("button", { name: /^Storefront/ })
        .first()
        .click();
      await btn("Storefront dev").waitFor();
      await go("Sessions");
      await click("Create session");
      await page.getByLabel("Session name").fill("Code & preview");
      await page.getByLabel("Session category").fill("development");
      await page.getByLabel("Item type").selectOption("run_profile");
      await click("Add item");
      const row = page.locator(".session-item-fields").first();
      await row.getByLabel("Item name").fill("Local server");
      await row.getByRole("combobox").selectOption("new-0");
      const profileWidth = await row.getByRole("combobox").evaluate((el) => el.offsetWidth);
      const nameWidth = await row.getByLabel("Item name").evaluate((el) => el.offsetWidth);
      assert.ok(Math.abs(profileWidth - nameWidth) <= 2, "The profile picker should use the entire column");
      const actionRows = await row.getByRole("button").evaluateAll((buttons) => buttons.map((btn) => btn.offsetTop));
      assert.equal(new Set(actionRows).size, 1, "Item actions should share a row when space permits");
      await page.getByLabel("Item type").selectOption("url");
      await click("Add item");
      await page.getByLabel("Web URL").fill("http://localhost:5173");
      await page.getByLabel("Wait for profile").selectOption({ label: "Local server" });
      const dependency = await page.getByLabel("Wait for profile").inputValue();
      const createForItem = row.getByRole("button", { name: "New run profile" });
      await createForItem.click();
      await projectChoice.selectOption("1");
      await profileDialog.getByLabel("Profile name").fill("Unsaved");
      await page.keyboard.press("Escape");
      await profileDialog.waitFor({ state: "hidden" });
      assert.equal(await row.getByRole("combobox").inputValue(), "new-0");
      await createForItem.click();
      await click("Add folder");
      await profileDialog.getByLabel("Profile name").waitFor();
      assert.equal(await profileDialog.getByLabel("Working directory").inputValue(), "/dev/Worker");
      await profileDialog.getByLabel("Discovered command").selectOption("-1");
      await profileDialog.getByLabel("Profile name").fill("Worker dev");
      await profileDialog.getByLabel("Executable").fill("npm");
      await profileDialog.getByLabel("Arguments, one per line").fill("run\ndev");
      await profileDialog.getByText("Advanced options").click();
      await click("Add variable");
      assert.equal(await profileDialog.getByRole("alert").count(), 0);
      assert.equal(await btn("Save and link").isDisabled(), true);
      const variable = profileDialog.getByLabel("Variable name");
      await variable.fill("BAD-NAME");
      await profileDialog.getByRole("alert").waitFor();
      await variable.fill("APP_MODE");
      await profileDialog.getByLabel("Variable value").fill("demo");
      await click("Add variable");
      await variable.last().fill("APP_MODE");
      await profileDialog.getByRole("alert").waitFor();
      await btn("Remove variable").last().click();
      assert.equal(await profileDialog.getByRole("alert").count(), 0);
      assert.equal(await btn("Save and link").isEnabled(), true);
      await profileDialog.getByLabel("Local port").fill("5173");
      assert.equal(await btn("Save and link").isDisabled(), true);
      await profileDialog.getByRole("alert").filter({ hasText: "For readiness checks" }).waitFor();
      await profileDialog.getByLabel("Process output marker").fill("Local:");
      await page.evaluate(() => {
        window.failProfileSave = true;
      });
      await click("Save and link");
      await profileDialog.getByRole("alert").waitFor();
      assert.equal(await profileDialog.getByLabel("Profile name").inputValue(), "Worker dev");
      await page.evaluate(() => {
        window.failProfileSave = false;
      });
      await click("Save and link");
      await profileDialog.waitFor({ state: "hidden" });
      assert.equal(await row.getByRole("combobox").inputValue(), "new-1");
      assert.equal(await row.getByLabel("Item name").inputValue(), "Local server");
      assert.equal(await page.getByLabel("Wait for profile").inputValue(), dependency);
      assert.equal(await page.getByLabel("Session name").inputValue(), "Code & preview");
      const profileArgs = (await calls()).filter(([name]) => name === "save_profile").at(-1)[1];
      assert.equal(profileArgs.command, "npm");
      assert.deepEqual(profileArgs.args, ["run", "dev"]);
      assert.equal(profileArgs.readiness.port, 5173);
      await click("Save session");
      await page.getByText("Code & preview", { exact: true }).first().waitFor();
      const session = (await calls()).find(([name]) => name === "save_work_session")[1];
      assert.equal(session.items.length, 2);
      assert.equal(session.items[0].value, "new-1");
      assert.equal(session.items[0].id, session.items[1].waits_for);
      assert.equal(await launches(), beforeProfiles);
      console.log("Run profiles, new folders, draft links, cancellation and save retry passed");
      await go("Preferences");
      await click("Lagoon");
      await page.locator(".page .language-picker select").selectOption("pt-BR");
      await page.getByRole("heading", { name: "Preferências" }).waitFor();
      await page.reload();
      await page.getByRole("heading", { name: "Sessões", exact: true }).waitFor();
      assert.equal(await page.locator(".opening").count(), 0);
      assert.equal(await page.locator("html").getAttribute("data-family"), "lagoon");
      await click("Criar sessão");
      await page.getByLabel("Categoria da sessão").fill("Análise de dados");
      await btn("+ conjuntos de dados").waitFor();
      await page.setViewportSize({ width: 560, height: 700 });
      await click("Adicionar projeto com comando");
      const ptProfile = page.getByRole("dialog", { name: "Novo perfil de execução" });
      await ptProfile.getByRole("combobox", { name: "Projeto", exact: true }).selectOption("1");
      await ptProfile.getByLabel("Nome do perfil").fill("API local");
      assert.ok(await ptProfile.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      await click("Salvar e vincular");
      await ptProfile.waitFor({ state: "hidden" });
      assert.equal(await page.getByLabel("Nome do item").inputValue(), "API local");
      assert.equal(await row.getByRole("combobox").inputValue(), "new-0");
      assert.deepEqual(errors, []);
      console.log("Batch, app language, palette persistence, new templates and tour completion passed");
    } catch (e) {
      console.log((await page.locator("body").innerText()).slice(-600));
      throw e;
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
