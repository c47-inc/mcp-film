#!/usr/bin/env node
// Install a reviewed copy. Switching branches must not change what a hook executes.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

// Only the previous reviewed scanner may be replaced automatically. A
// customization or missing hook requires a separate local review.
const previous = "3a13db4377e6c7fc457e6cfd9ebe24a9d0cfafe2d6c8d4a0675216b3ab93e22a";
const refresh = process.argv[2] === "--refresh";
if (process.argv.length !== (refresh ? 3 : 2)) {
  console.error("Usage: node scripts/install-public-checks.mjs [--refresh]");
  process.exit(2);
}
const root = fileURLToPath(new URL("../", import.meta.url));
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
if (git("config", "--default", "", "--get", "core.hooksPath")) {
  throw new Error("A custom hooks directory is configured. Keep your existing hooks and integrate the checks manually.");
}
const dir = git("rev-parse", "--path-format=absolute", "--git-path", "hooks");
const scanner = fs.readFileSync(new URL("check-public.mjs", import.meta.url), "utf8");
const files = [
  ["mcp-film-check.mjs", scanner],
  ["pre-commit", '#!/bin/sh\nexec node "$(dirname "$0")/mcp-film-check.mjs" --staged\n'],
  ["commit-msg", '#!/bin/sh\nexec node "$(dirname "$0")/mcp-film-check.mjs" --message "$1"\n'],
];
if (!refresh) fs.mkdirSync(dir, { recursive: true });
const pending = [];
let replace;
for (const [name, body] of files) {
  const target = path.join(dir, name);
  const entry = fs.lstatSync(target, { throwIfNoEntry: false });
  if (!entry && !refresh) {
    pending.push([target, body]);
    continue;
  }
  if (entry?.isFile() && (entry.mode & 0o100)) {
    const current = fs.readFileSync(target);
    if (current.equals(Buffer.from(body))) continue;
    if (refresh && name === "mcp-film-check.mjs" && createHash("sha256").update(current).digest("hex") === previous) {
      replace = target;
      continue;
    }
  }
  throw new Error("A required hook or scanner differs or is missing. Review locally. No files changed.");
}
if (replace) {
  // After checking both hooks, replace the pinned copy atomically.
  const temp = fs.mkdtempSync(path.join(dir, ".public-checks-"));
  try {
    const next = path.join(temp, "scanner");
    fs.writeFileSync(next, scanner, { flag: "wx", mode: 0o755 });
    fs.renameSync(next, replace);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
for (const [target, body] of pending) fs.writeFileSync(target, body, { flag: "wx", mode: 0o755 });
console.log("Public content checks are installed for this repository.");
