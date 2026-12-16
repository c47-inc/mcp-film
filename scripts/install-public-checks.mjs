#!/usr/bin/env node
// Install a reviewed copy. Switching branches must not change what a hook executes.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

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
fs.mkdirSync(dir, { recursive: true });
const pending = [];
for (const [name, body] of files) {
  const target = path.join(dir, name);
  const entry = fs.lstatSync(target, { throwIfNoEntry: false });
  if (!entry) pending.push([target, body]);
  else if (!entry.isFile() || fs.readFileSync(target, "utf8") !== body || !(entry.mode & 0o100)) {
    throw new Error("An existing hook or scanner differs. Review it before installing. No files changed.");
  }
}
for (const [target, body] of pending) fs.writeFileSync(target, body, { flag: "wx", mode: 0o755 });
console.log("Public content checks are installed for this repository.");
