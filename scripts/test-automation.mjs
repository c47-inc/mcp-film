import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkPaths } from "./check-catalog-pr.mjs";
import { review } from "./curator-review.mjs";

// No untrusted prose, redirected URLs or new vendor identities in public reports.
const marker = "UNREVIEWED_CANARY";
const entry = (slug, repo = slug) => ({
  slug, verified: "2026-01-01", links: { repo: "https://github.com/test/" + repo },
});
const entries = [
  entry("a"), entry("b", "../invalid"), entry("c"),
  { ...entry("gone"), status: "archived" }, entry("late"), entry("bad\n" + marker),
];
const health = { endpoints: {}, packages: { late: { consecutive_failures: 3 } } };
const calls = [];
const fake = async path => {
  calls.push(path);
  if (path.startsWith("/search/")) return Response.json({ items: [{ private: false, full_name: marker }] });
  if (path === "/repos/test/late") return new Response(marker, { status: 301 });
  return Response.json({ archived: true, description: marker });
};
const output = await review(entries, health, fake, new Date("2026-02-10T12:00:00Z"));
assert.deepEqual(calls.slice(0, -1), ["/repos/test/late", "/repos/test/a"]);
assert.match(calls.at(-1), /^\/search\/repositories\?/);
assert.match(output, /Repeated probe failures. Check the repository move/);
assert.match(output, /Check project status/);
assert.match(output, /Check the vendor documentation/);
assert.match(output, /Review new repository candidates/);
assert.doesNotMatch(output, /CANARY|gone|\/mcps\/c\//);
await assert.rejects(review(entries, health, async () => new Response(marker, { status: 403 })));
const quiet = await review([], health, async () => Response.json({ items: [] }));
assert.doesNotMatch(quiet, /candidates/);

// Parse the entire NUL-delimited Git diff. A safe first path grants no rights
// to further files. No symlinks, executable bits, submodules or odd filenames.
const change = (file, mode = "100644") => `:100644 ${mode} ${"a".repeat(40)} ${"b".repeat(40)} M\0${file}\0`;
const good = change("data/registry/example.json");
checkPaths(Buffer.from(good + change("data/logos/example.png")));
for (const bad of [
  "data/health.json", "data/site.json", "data/../package.json", "data/.env.json",
  "data/registry/a.json\nx", "data/registry/a.json\n", "data/temp.js", "package.json",
]) assert.throws(() => checkPaths(Buffer.from(good + change(bad))));
for (const mode of ["100755", "120000", "160000"]) {
  assert.throws(() => checkPaths(Buffer.from(good + change("data/registry/test.json", mode))));
}
assert.throws(() => checkPaths(Buffer.from(good.slice(0, -1))));
assert.throws(() => checkPaths(Buffer.concat([Buffer.from(good), Buffer.from([0xff])])));

// These three jobs never need repository writes, model credentials or PR code.
const workflow = name => readFileSync(new URL("../.github/workflows/" + name + ".yml", import.meta.url), "utf8");
for (const name of ["curator", "auto-merge", "production-monitor"]) {
  const yaml = workflow(name);
  assert.match(yaml, /contents: read/);
  assert.doesNotMatch(yaml, /^\s*(?:schedule|-\s+cron):/m);
  if (name !== "auto-merge") assert.match(yaml, /^\s*workflow_dispatch:/m);
  assert.match(yaml, /persist-credentials: false/);
  assert.doesNotMatch(yaml, /: write|git push|gh (?:pr|issue)|pull_request_target|claude-code-action|ANTHROPIC_API_KEY/);
}
assert.match(workflow("auto-merge"), /pull_request\.base\.sha/);
const probe = workflow("health");
assert.match(probe, /^\s*-\s+cron:/m);
for (const required of ["git add -- data/health.json", "--staged", "--message -", "git write-tree", "--match-head-commit", "--subject", "--body"]) {
  assert.ok(probe.includes(required));
}
assert.doesNotMatch(probe, /--force|--no-verify|git add -A|git add \./);
for (const name of ["curator", "auto-merge", "health", "deploy"]) {
  assert.doesNotMatch(workflow(name), /POSTHOG_|run: npm test\s*$/m);
}
console.log("Automation checks passed.");
