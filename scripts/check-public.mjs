#!/usr/bin/env node
// Check public text without copying a suspected leak into the CI log.
import fs from "node:fs";
import path from "node:path";
import { isUtf8 } from "node:buffer";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Git runs commit hooks from the active working tree, including linked worktrees.
const root = process.argv[2] === "--staged" ? process.cwd() : fileURLToPath(new URL("../", import.meta.url));
const rules = [
  ["private session link", /https?:\/\/(?:www\.)?(?:claude\.ai\/(?:code|chat)|chatgpt\.com\/(?:c|codex\/tasks))\/[a-z0-9_-]+|t3-thread:\/\/v\d+\//i],
  ["internal planning field", /\b[a-z0-9]+[_-]growth[_-](?:checks?|targets?|plan|strategy)\b/i],
  ["internal planning field", /\b(?:(?:growth|acquisition|conversion|referral|revenue|traffic)[ _-](?:strategy|goals?|targets?|plan|objectives?)|(?:internal|confidential)[ _-](?:strategy|roadmap|goals?))\b/i],
  ["private event data", /\b(?:raw_(?:search|query|prompt|brief|feedback)|(?:user|visitor)_(?:query|text|prompt|email)|search_query|feedback_text|distinct_id|person_id|session_id|client_ip|ip_address)["']?\s*[:=]\s*["'][^"'\n]+["']/i],
  ["private analytics identifier", /\bposthog\s+(?:project|dashboard|account)(?:\s+id)?\s*[:#=]?\s*\d{3,}\b/i],
  ["acquisition figures", /\b(?:cited|citations?|traffic|handoffs?)\b[^\n"\x27]{0,60}?\d[\d,]*(?:\.\d+)?\s*(?:times|x\b|%|\u00d7)|\b\d[\d,]*(?:\.\d+)?\s*%?\s*(?:of (?:our |the )?)?(?:(?:ai|copilot|organic|search|referral)\s+)?(?:citations?|handoffs?|traffic share)\b/i],
  ["private analytics link", /\bposthog\.com\/(?:project(?:s)?|dashboard|insights?|shared(?:_dashboard)?)\//i],
  ["private dashboard link", /\b(?:dash\.cloudflare\.com\/[a-f0-9]{32}|analytics\.google\.com\/analytics\/web\/[^"\s]*\/p\d+|search\.google\.com\/search-console\/[^\s"]*resource_id=)/i],
  ["private project or account ID", /\b(?:POSTHOG_PROJECT_ID|CLOUDFLARE_ACCOUNT_ID)["']?\s*[:=]\s*["']?(?:\d{3,}|[\da-f]{32})\b/i],
  ["private key", /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/],
  // phc_ is the browser ingestion token. Never publish a personal key.
  ["credential", /\b(?:phx_|phs_|gh[pousr]_|github_pat_|glpat-|sk-|[rs]k_live_|npm_|pypi-|xox[baprs]-|AKIA|ASIA|AIza)[a-zA-Z0-9_-]{16,}/],
  ["credential", /\b(?:authorization["']?\s*[:=]\s*["']?(?:bearer|basic)\s+|(?:[_a-z0-9-]{1,48}[_-])?(?:api[_-]?key|(?:api|auth|access|refresh)[_-]?token|(?:client[_-]?)?secret|password|analytics_salt)["']?\s*[:=]\s*["']?)(?!(?:[a-z0-9]+[_-]){0,2}your[_-])[a-z0-9_.+/-]{16,}/i],
  ["credential", /\bhttps?:\/\/[a-z0-9.%_+-]+:[^/\s@"'<>]+@|\beyJ[a-z0-9_-]{8,}\.eyJ[a-z0-9_-]{8,}\.[a-z0-9_-]{12,}\b/i],
  ["usage figures", /\b\d[\d,]*(?:\.\d+)?[kmb]?\s+(?:(?:unique|active|monthly|weekly|daily|human|site|new|returning|browser|organic|search|distinct)\s+){0,3}(?:visitors?|visits?|page ?views?|impressions?|clicks?|referrals?|sessions?|sign[- ]?ups?|[dwm]au|active users?|people (?:used|clicked|visited)|mcpfilm_\w+ events?)\b/i],
  ["usage figures", /\b\d+(?:\.\d+)?%\s+(?:ctr|conversion rate|click[- ]through rate|of (?:our |the )?traffic)\b/i],
  ["usage figures", /\b(?:(?:unique|active|monthly|weekly|daily|human|organic|search|referral|total)[ _-]?){0,3}(?:visitors?|visits?|page[ _-]?views?|sessions?|clicks?|impressions?|sign[ _-]?ups?|users?|citations?|handoffs?|referrals?|traffic|ctr|[dwm]au|conversions?|conversion[ _-]?rate|revenue|mrr|arr)(?:[ _-](?:count|share|rate|total|usd|pct))?["']?\s*(?:[:=]|was|were|of|at|reached|rose to|fell to|grew to|hit)\s*["']?[$€£]?\d/i],
  ["usage figures", /\b\d[\d,]*(?:\.\d+)?[kmb]?\s*(?:%\s*(?:of (?:our |the )?)?)?(?:(?:organic|paid|referral|search|direct|monthly|active|new)\s+){0,2}(?:traffic|signups?|conversions?|revenue|mrr|arr|(?:active|new|monthly|returning) users?)\b/i],
];

function check(label, text) {
  for (const [reason, pattern] of rules) {
    const match = pattern.exec(text);
    if (!match) continue;
    const line = text.slice(0, match.index).split("\n").length;
    console.error(`${label}:${line} — possible ${reason}. Review privately.`);
    process.exitCode = 1;
    return false;
  }
  return true;
}

function reject(reason) {
  console.error(`${reason}. Review privately.`);
  process.exitCode = 1;
}

function* files(dir) {
  for (const item of fs.readdirSync(path.resolve(root, dir), { withFileTypes: true })) {
    const file = path.join(dir, item.name);
    if (!item.isDirectory()) yield file;
    else if (![".git", "node_modules", ".wrangler"].includes(item.name)) yield* files(file);
  }
}

const git = (...args) => execFileSync("git", args, {
  cwd: root, stdio: "pipe", maxBuffer: 32 * 1024 * 1024,
});

// These are the project's binary assets. Some GitHub avatars are JPEGs
// even though the logo fetcher saves them with a .png extension.
function asset(file, data) {
  if (file.endsWith(".woff2")) {
    return data.length >= 48 && data.toString("ascii", 0, 4) === "wOF2" && data.readUInt32BE(8) === data.length;
  }
  if (!file.endsWith(".png")) return false;
  return (data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
      && data.subarray(-8).equals(Buffer.from("49454e44ae426082", "hex")))
    || (data.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")) && data.subarray(-2).equals(Buffer.from("ffd9", "hex")));
}

function checkText(label, data, file = "") {
  if (data.includes(0) || !isUtf8(data)) {
    if (!asset(file, data)) return reject(`${label} — unrecognized binary or invalid text encoding`);
    // Also check for plain-text credentials in asset metadata.
    return check(label, data.toString("latin1"));
  }
  const text = data.toString("utf8");
  if (!check(label, text)) return;
  if (file.endsWith(".json") && /\\(?:u|\/)/.test(text)) {
    // Check escaped JSON as a consumer sees it, in addition to the raw bytes.
    check(`${label} (decoded JSON)`, JSON.stringify(JSON.parse(text)));
  }
}

let sequence = 0;
function checkFile(file, data) {
  if (/(?:^|\/)(?:\.private\/|\.env(?:\.(?!example$).*)?$|\.dev\.vars(?:\..*)?$|\.npmrc$|\.netrc$|\.pypirc$|\.git-credentials$|id_(?:rsa|ed25519)$)|\.(?:key|p12|pfx|pem)$/i.test(file)
      || rules.some(([, pattern]) => pattern.test(file))) {
    return reject("Possible private filename");
  }
  // The filename itself may contain private text or a workflow command.
  sequence++;
  const label = process.stderr.isTTY && !process.env.CI ? JSON.stringify(file) : `file #${sequence}`;
  checkText(label, data, file);
}

// Read the index so a later edit or partial staging cannot hide staged text.
function scanStaged() {
  const raw = git("diff", "--cached", "--raw", "--no-renames", "--no-abbrev", "--diff-filter=AMT", "-z");
  if (!isUtf8(raw)) return reject("Invalid staged filename");
  const entries = raw.toString().split("\0");
  for (let i = 0; i < entries.length - 1; i += 2) {
    const [, mode, , oid] = entries[i].split(" ");
    if (mode !== "100644" && mode !== "100755") return reject("Unexpected staged file type");
    checkFile(entries[i + 1], git("cat-file", "blob", oid));
  }
}

function scan(includeDist = true) {
  // A source archive may lack Git metadata. In a checkout, honor ignored private files.
  const raw = fs.existsSync(path.join(root, ".git"))
    ? git("ls-files", "-z", "--cached", "--others", "--exclude-standard") : null;
  if (raw && !isUtf8(raw)) return reject("Invalid source filename");
  const paths = raw ? raw.toString().split("\0").filter(Boolean) : files(".");
  const targets = new Set(paths);
  if (!includeDist) {
    for (const file of targets) if (file.startsWith("dist/")) targets.delete(file);
  } else {
    const dist = fs.lstatSync(path.join(root, "dist"), { throwIfNoEntry: false });
    if (dist && !dist.isDirectory()) return reject("Unexpected output directory type");
    if (dist) for (const file of files("dist")) targets.add(file);
  }
  for (const file of targets) {
    const full = path.resolve(root, file);
    const entry = fs.lstatSync(full, { throwIfNoEntry: false });
    if (!entry) continue; // Tracked deletion.
    if (!entry.isFile()) return reject("Unexpected file type");
    checkFile(file, fs.readFileSync(full));
  }
}

const [mode, source, ...extra] = process.argv.slice(2);
try {
  if (!mode) scan();
  else if (mode === "--source" && !source) scan(false);
  else if (mode === "--staged" && !source) scanStaged();
  else if (mode === "--message" && source && !extra.length) {
    checkText("commit message", fs.readFileSync(source === "-" ? 0 : source));
  } else {
    console.error("Usage: node scripts/check-public.mjs [--source | --staged | --message <file|->]");
    process.exitCode = 2;
  }
} catch {
  console.error("Public content check could not read its input. Review files and permissions locally.");
  process.exitCode = 2;
}
