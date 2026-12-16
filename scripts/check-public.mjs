#!/usr/bin/env node
// Check public text without copying a suspected leak into the CI log.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Git runs commit hooks from the active working tree, including linked worktrees.
const root = process.argv[2] === "--staged" ? process.cwd() : fileURLToPath(new URL("../", import.meta.url));
const rules = [
  ["private session link", /https?:\/\/(?:www\.)?(?:claude\.ai\/(?:code|chat)|chatgpt\.com\/(?:c|codex\/tasks))\/[a-z0-9_-]+|t3-thread:\/\/v\d+\//i],
  ["internal planning field", /\b[a-z0-9]+[_-]growth[_-](?:checks?|targets?|plan|strategy)\b/i],
  ["private analytics identifier", /\bposthog\s+(?:project|dashboard|account)(?:\s+id)?\s*[:#=]?\s*\d{3,}\b/i],
  ["acquisition figures", /\b(?:cited|citations?|traffic|handoffs?)\b[^\n"\x27]{0,60}?\d[\d,]*(?:\.\d+)?\s*(?:times|x\b|%|\u00d7)|\b\d[\d,]*(?:\.\d+)?\s*%?\s*(?:of (?:our |the )?)?(?:(?:ai|copilot|organic|search|referral)\s+)?(?:citations?|handoffs?|traffic share)\b/i],
  ["private analytics link", /\bposthog\.com\/(?:project(?:s)?|dashboard|insights?|shared(?:_dashboard)?)\//i],
  ["private project or account ID", /\b(?:POSTHOG_PROJECT_ID|CLOUDFLARE_ACCOUNT_ID)["']?\s*[:=]\s*["']?(?:\d{3,}|[\da-f]{32})\b/i],
  ["private key", /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/],
  // phc_ is the browser ingestion token. Never publish a personal key.
  ["credential", /\b(?:phx_|phs_|gh[pousr]_|github_pat_|glpat-|sk-|[rs]k_live_|npm_|pypi-|xox[baprs]-|AKIA|ASIA|AIza)[a-zA-Z0-9_-]{16,}/],
  ["credential", /\b(?:[a-z0-9_]{1,48}_)?(?:api_?key|api_?token|secret|password|analytics_salt)["']?\s*[:=]\s*["']?[a-z0-9_+\/-]{22,}/i],
  ["usage figures", /\b\d[\d,]*(?:\.\d+)?[kmb]?\s+(?:(?:unique|active|monthly|weekly|daily|human|site|new|returning|browser|organic|search|distinct)\s+){0,3}(?:visitors?|visits?|page ?views?|impressions?|clicks?|referrals?|sessions?|sign[- ]?ups?|[dwm]au|active users?|people (?:used|clicked|visited)|mcpfilm_\w+ events?)\b/i],
  ["usage figures", /\b(?:visitors?|page ?views?|impressions?|[dwm]au|ctr|conversion rate)["']?\s*[:=]\s*["']?\d|\b\d+(?:\.\d+)?%\s+(?:ctr|conversion rate|click[- ]through rate|of (?:our |the )?traffic)\b/i],
];

function check(label, text) {
  for (const [reason, pattern] of rules) {
    const match = pattern.exec(text);
    if (!match) continue;
    const line = text.slice(0, match.index).split("\n").length;
    console.error(`${label}:${line} — possible ${reason}. Review privately.`);
    process.exitCode = 1;
    break;
  }
}

function* files(dir) {
  for (const item of fs.readdirSync(path.resolve(root, dir), { withFileTypes: true })) {
    const file = path.join(dir, item.name);
    if (item.isFile()) yield file;
    else if (item.isDirectory() && ![".git", "node_modules", ".wrangler", ".private"].includes(item.name)) yield* files(file);
  }
}

const git = (...args) => execFileSync("git", args, {
  cwd: root, stdio: "pipe", maxBuffer: 32 * 1024 * 1024,
});

function checkFile(file, data) {
  if (/(?:^|\/)(?:\.private\/|\.env(?:\.(?!example$).*)?$|\.dev\.vars(?:\..*)?$)|\.(?:key|p12|pem)$/i.test(file)
      || rules.some(([, pattern]) => pattern.test(file))) {
    console.error("[private filename] — review the path privately.");
    process.exitCode = 1;
  } else if (!data.includes(0)) {
    check(JSON.stringify(file), data.toString("utf8"));
  }
}

// Read the index so a later edit or partial staging cannot hide staged text.
function scanStaged() {
  const paths = git("diff", "--cached", "--name-only", "--diff-filter=ACMRT", "-z").toString().split("\0");
  for (const file of paths.filter(Boolean)) checkFile(file, git("cat-file", "blob", ":" + file));
}

function scan(includeDist = true) {
  // A source archive may lack Git metadata. In a checkout, honor ignored private files.
  const paths = fs.existsSync(path.join(root, ".git"))
    ? git("ls-files", "-z", "--cached", "--others", "--exclude-standard").toString().split("\0").filter(Boolean)
    : files(".");
  const targets = new Set(paths);
  if (!includeDist) {
    for (const file of targets) if (file.startsWith("dist/")) targets.delete(file);
  } else if (fs.existsSync(path.join(root, "dist"))) for (const file of files("dist")) targets.add(file);
  for (const file of targets) {
    const full = path.resolve(root, file);
    if (!fs.lstatSync(full, { throwIfNoEntry: false })?.isFile()) continue;
    checkFile(file, fs.readFileSync(full));
  }
}

const [mode, source, ...extra] = process.argv.slice(2);
try {
  if (!mode) scan();
  else if (mode === "--source" && !source) scan(false);
  else if (mode === "--staged" && !source) scanStaged();
  else if (mode === "--message" && source && !extra.length) {
    check("commit message", fs.readFileSync(source === "-" ? 0 : source, "utf8"));
  } else {
    console.error("Usage: node scripts/check-public.mjs [--source | --staged | --message <file|->]");
    process.exitCode = 2;
  }
} catch {
  console.error("Public content check could not read its input. Review files and permissions locally.");
  process.exitCode = 2;
}
