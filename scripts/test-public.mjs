// All fixtures are synthetic. Run the scanner against a disposable source archive.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "directory-public-"));
const script = "scripts/check-public.mjs";
const marker = "SYNTHETIC_CANARY";
const run = (args, input, expected) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], { cwd: root, input, encoding: "utf8" });
  assert.ok(!(stdout + stderr).includes(marker), "scanner echoed private text");
  assert.equal(status, expected);
  return stderr;
};
try {
  for (const dir of ["scripts", "dist", "packages/mcp-server"]) fs.mkdirSync(path.join(root, dir), { recursive: true });
  fs.copyFileSync(new URL("./check-public.mjs", import.meta.url), path.join(root, script));
  const message = ["--message", "-"];
  run(message, "Fix directory filters\n\nCheck the empty state in a browser.", 0);
  run(message, "Describe 12 servers and 3 endpoints", 0);
  run(message, ["phc_", marker, marker].join(""), 0);
  for (const value of [
    ["https://us.posthog.com", "project", "demo", "dashboard", "demo"].join("/"),
    "phx_" + marker.repeat(2), "github_pat_" + marker.repeat(2),
    "API_TOKEN=" + marker.repeat(2), ["POSTHOG_PROJECT_ID", "5555"].join("="),
    [123, "monthly human visitors"].join(" "), ["1.2%", "CTR"].join(" "),
    ["https://claude.ai", "code", marker].join("/"), ["example", "growth", "checks"].join("_"),
    ["PostHog project", "5555"].join(" "), ["Cited example.org", "123 times"].join(" "),
    ["321", "AI citations"].join(" "), ["Raw handoffs were", "45x"].join(" "),
  ]) {
    assert.match(run(message, `Update headings\n\n${marker} ${value}`, 1), /commit message:3/);
  }
  const file = path.join(root, "message");
  fs.writeFileSync(file, `Update links\n\n${marker} ${[321, "impressions"].join(" ")}`);
  run(["--message", file], "", 1);
  fs.unlinkSync(file);
  run(["--message", file], "", 2);
  run([], "", 0);
  for (const name of ["README.md", "dist/index.html", "packages/mcp-server/pulse.snapshot.json"]) {
    fs.writeFileSync(path.join(root, name), "phx_" + marker.repeat(2));
  }
  const sourceOnly = run(["--source"], "", 1);
  assert.ok(!sourceOnly.includes("index.html") && sourceOnly.includes("pulse.snapshot.json"));
  const report = run([], "", 1);
  for (const file of ["README.md", "index.html", "pulse.snapshot.json"]) assert.ok(report.includes(file));
  // Never use the caller's index or working tree, including when run by a hook.
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith("GIT_")) delete env[name];
  env.GIT_CONFIG_GLOBAL = os.devNull;
  env.GIT_CONFIG_NOSYSTEM = "1";
  const git = (...args) => execFileSync("git", args, { cwd: root, env, stdio: "pipe" });
  git("init", "--quiet");
  git("add", "--force", "README.md");
  fs.writeFileSync(path.join(root, "README.md"), "Directory setup");
  const staged = () => spawnSync(process.execPath, [script, "--staged"], { cwd: root, env, encoding: "utf8" });
  const rejected = staged();
  assert.equal(rejected.status, 1);
  assert.ok(!rejected.stderr.includes(marker) && rejected.stderr.includes("README.md"));
  git("add", "README.md");
  assert.equal(staged().status, 0);
  fs.writeFileSync(path.join(root, ".env.local"), marker);
  git("add", "--force", ".env.local");
  const privateFile = staged();
  assert.equal(privateFile.status, 1);
  assert.ok(!privateFile.stderr.includes(marker) && !privateFile.stderr.includes(".env.local"));
  const installer = "scripts/install-public-checks.mjs";
  fs.copyFileSync(new URL("./install-public-checks.mjs", import.meta.url), path.join(root, installer));
  const install = () => spawnSync(process.execPath, [installer], { cwd: root, env, encoding: "utf8" }).status;
  const hooks = path.join(root, ".git", "hooks");
  const pre = path.join(hooks, "pre-commit");
  fs.mkdirSync(hooks, { recursive: true });
  fs.writeFileSync(pre, "existing");
  assert.notEqual(install(), 0);
  assert.equal(fs.readFileSync(pre, "utf8"), "existing");
  assert.equal(fs.existsSync(path.join(hooks, "commit-msg")), false);
  fs.unlinkSync(pre);
  assert.equal(install(), 0);
  assert.equal(install(), 0);
  const hook = (...args) => spawnSync("git", ["hook", "run", ...args], { cwd: root, env, encoding: "utf8" });
  assert.equal(hook("pre-commit").status, 1);
  git("rm", "--cached", ".env.local");
  assert.equal(hook("pre-commit").status, 0);
  fs.writeFileSync(file, "Update public docs\n\n" + ["phx_", marker, marker].join(""));
  const denied = hook("commit-msg", "--", file);
  assert.equal(denied.status, 1);
  assert.ok(!denied.stderr.includes(marker));
  fs.writeFileSync(file, "Update public docs");
  assert.equal(hook("commit-msg", "--", file).status, 0);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log("Public content checks passed.");
