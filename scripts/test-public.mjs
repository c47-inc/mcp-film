// All fixtures are synthetic. Run the scanner against a disposable source archive.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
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
  run(message, ["Authorization", "Bearer YOUR_PROVIDER_API_KEY"].join(": "), 0);
  run(message, "Support OAuth refresh tokens in a client session", 0);
  run(message, "Document a free plan for 3 users", 0);
  run(message, "Refresh 7 listings and fix a referral link", 0);
  for (const value of [
    ["https://us.posthog.com", "project", "demo", "dashboard", "demo"].join("/"),
    "phx_" + marker.repeat(2), "github_pat_" + marker.repeat(2),
    "API_TOKEN=" + marker.repeat(2), ["POSTHOG_PROJECT_ID", "5555"].join("="),
    [123, "monthly human visitors"].join(" "), ["1.2%", "CTR"].join(" "),
    ["https://claude.ai", "code", marker].join("/"), ["example", "growth", "checks"].join("_"),
    ["PostHog project", "5555"].join(" "), ["Cited example.org", "123 times"].join(" "),
    ["321", "AI citations"].join(" "), ["Raw handoffs were", "45x"].join(" "),
    ["Authorization", "Bearer " + marker].join(": "),
    ["client_secret", marker].join("="), ["https://test", marker + "@example.org"].join(":"),
    ["internal", "roadmap"].join(" "), ["referral", "targets"].join("_"),
    JSON.stringify({ raw_query: marker }), JSON.stringify({ distinct_id: marker }),
    ["https://dash.cloudflare.com", "a".repeat(32)].join("/"),
    ["weekly_active_users", "432"].join(": "), ["sessions reached", 321].join(" "),
    ["12.5%", "organic traffic"].join(" "), ["MRR was", "$500"].join(" "),
    JSON.stringify({ ["monthly_visitors"]: 123 }), JSON.stringify({ ["referral_clicks"]: "23" }),
  ]) {
    assert.match(run(message, `Update headings\n\n${marker} ${value}`, 1), /commit message:3/);
  }
  run(message, Buffer.from("Update listings\0" + marker), 1);
  run(message, Buffer.from([0xff, 0x80]), 1);
  const file = path.join(root, "message");
  fs.writeFileSync(file, `Update links\n\n${marker} ${[321, "impressions"].join(" ")}`);
  run(["--message", file], "", 1);
  fs.unlinkSync(file);
  run(["--message", file], "", 2);
  run([], "", 0);
  const hidden = path.join(root, marker + ".json");
  fs.writeFileSync(hidden, JSON.stringify({ notes: "phx_" + marker.repeat(2) }).replace("phx", "\\u0070hx"));
  assert.match(run(["--source"], "", 1), /decoded JSON/);
  fs.unlinkSync(hidden);
  for (const name of ["README.md", "dist/index.html", "packages/mcp-server/pulse.snapshot.json"]) {
    fs.writeFileSync(path.join(root, name), "phx_" + marker.repeat(2));
  }
  const sourceOnly = run(["--source"], "", 1);
  assert.equal(sourceOnly.trim().split("\n").length, 2);
  const report = run([], "", 1);
  assert.equal(report.trim().split("\n").length, 3);
  assert.ok(!report.includes("README.md") && !report.includes("index.html"));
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
  assert.ok(!rejected.stderr.includes(marker) && rejected.stderr.includes("file #1"));
  git("add", "README.md");
  assert.equal(staged().status, 0);
  for (const [name, body] of [
    [".npmrc", marker], [".git-credentials", marker], ["hidden.json", Buffer.from("ok\0" + marker)],
    ["report.png", Buffer.from("ok\0" + marker)],
    ["logo.png", Buffer.concat([Buffer.from("ffd8ff", "hex"), Buffer.from("phx_" + marker), Buffer.from("ffd9", "hex")])],
    [marker + "\n.txt", ["search_clicks", 456].join("=")],
  ]) {
    fs.writeFileSync(path.join(root, name), body);
    git("add", "--force", "--", name);
    const result = staged();
    assert.equal(result.status, 1);
    assert.ok(!result.stderr.includes(marker));
    git("rm", "--quiet", "--cached", "--", name);
  }
  fs.symlinkSync("README.md", hidden);
  git("add", "--", path.basename(hidden));
  assert.equal(staged().status, 1);
  git("rm", "--quiet", "--cached", "--", path.basename(hidden));
  fs.writeFileSync(path.join(root, ".env.local"), marker);
  git("add", "--force", ".env.local");
  const privateFile = staged();
  assert.equal(privateFile.status, 1);
  assert.ok(!privateFile.stderr.includes(marker) && !privateFile.stderr.includes(".env.local"));
  const installer = "scripts/install-public-checks.mjs";
  fs.copyFileSync(new URL("./install-public-checks.mjs", import.meta.url), path.join(root, installer));
  const install = (...args) => spawnSync(process.execPath, [installer, ...args], { cwd: root, env, encoding: "utf8" }).status;
  const hooks = path.join(root, ".git", "hooks");
  const pre = path.join(hooks, "pre-commit");
  fs.mkdirSync(hooks, { recursive: true });
  fs.writeFileSync(pre, "existing");
  assert.notEqual(install(), 0);
  assert.equal(fs.readFileSync(pre, "utf8"), "existing");
  assert.equal(fs.existsSync(path.join(hooks, "commit-msg")), false);
  fs.unlinkSync(pre);
  assert.notEqual(install("--refresh"), 0);
  assert.equal(install(), 0);
  assert.equal(install(), 0);
  assert.equal(install("--refresh"), 0);
  assert.notEqual(install("--unknown"), 0);
  const pinned = path.join(hooks, "mcp-film-check.mjs");
  const current = fs.readFileSync(pinned);
  fs.writeFileSync(pinned, marker);
  assert.notEqual(install("--refresh"), 0);
  assert.equal(fs.readFileSync(pinned, "utf8"), marker);
  // Trust a synthetic prior version only inside this disposable installer.
  const installerPath = path.join(root, installer);
  const digest = createHash("sha256").update(marker).digest("hex");
  fs.writeFileSync(installerPath, fs.readFileSync(installerPath, "utf8").replace(/"[a-f0-9]{64}"/, JSON.stringify(digest)));
  assert.notEqual(install(), 0);
  const originalHook = fs.readFileSync(pre);
  fs.writeFileSync(pre, "custom");
  assert.notEqual(install("--refresh"), 0);
  assert.equal(fs.readFileSync(pinned, "utf8"), marker);
  assert.equal(fs.readFileSync(pre, "utf8"), "custom");
  fs.writeFileSync(pre, originalHook);
  assert.equal(install("--refresh"), 0);
  assert.ok(fs.readFileSync(pinned).equals(current));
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
