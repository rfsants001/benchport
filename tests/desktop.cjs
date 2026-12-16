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
    const page = await browser.newPage({ viewport: { width: 1450, height: 920 }, reducedMotion: "reduce" });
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
    await page.addInitScript(() => {
      const calls = (window.benchportCalls = []);
      const runs = new Map();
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
          if (name === "app_version") return "Benchport 0.1.0";
          if (name === "session_checks" || name === "all_memberships") return {};
          if (name === "catalog_profiles")
            return (await Promise.all(projects.map((p) => this.invoke("list_profiles", { projectId: p.id })))).flat();
          if (name === "recipe_requirements") return [];
          if (name === "list_archived") return [];
          if (name === "cancel_preparation" || name === "set_archived") return;
          if (name === "cleanup_credentials" || name === "count_credentials") return 0;
          if (name === "open_session_item" || name === "remove_project") return;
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
                ],
                profiles: ["p1"],
              },
            ];
          if (name === "list_profiles")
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
                ];
          if (name === "launch_order") return args.profiles.map((profile) => ({ profile, waits_on: [] }));
          if (["dependencies", "list_previews", "list_networks"].includes(name)) return [];
          if (name === "vpn_status") return null;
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
          if (name === "detect_commands") return [{ label: "Develop", command: "dev", args: [] }];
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
    });
    await page.goto("https://benchport.test/");
    await page.locator(".opening img").waitFor();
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
      await click("Open session");
      await click("Open all");
      await page.waitForFunction(() => window.benchportCalls.filter(([n]) => n === "start_run").length === 2);
      await page.waitForTimeout(250);
      await go("Sessions");
      await click("Open session");
      await click("Return to workspace");
      await go("Sessions");
      assert.equal(await btn("Stop session").count(), 1);
      await click("Stop session");
      await page.waitForTimeout(450);
      assert.equal(await btn("Stop session").count(), 0);
      assert.equal(await page.getByText(/Stopped/).count(), 2);
      await page.evaluate(() => (window.fail = false));
      await go("Network");
      await page.getByText("Active grant").waitFor();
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
      for (const theme of ["Carbon", "Paper"]) {
        await go("Preferences");
        await click(theme);
        for (const [width, height] of [
          [1200, 800],
          [900, 600],
          [640, 480],
          [426, 320],
        ]) {
          await page.setViewportSize({ width, height });
          for (const name of ["Library", "Workspace", "History", "Sessions", "Recipes", "Network", "Preferences"]) {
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
      console.log("7 screens × 4 sizes × 2 themes passed");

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
