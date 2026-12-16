// Materialize only reviewed data paths from a synthetic merge in a clean CI
// checkout. Neither contributor scripts nor symlinks may enter the test run.
import { execFileSync } from "node:child_process";
import { isUtf8 } from "node:buffer";
import { pathToFileURL } from "node:url";

export function checkPaths(raw) {
  if (!isUtf8(raw)) throw new Error("Invalid file name");
  const entries = raw.toString("utf8").split("\0");
  if (entries.pop() !== "" || !entries.length || entries.length % 2) throw new Error("Missing changes");
  for (let i = 0; i < entries.length; i += 2) {
    const [modes, file] = entries.slice(i, i + 2);
    if (!/^:(?:000000 100644|100644 100644|100644 000000) [a-f0-9]{40} [a-f0-9]{40} [AMD]$/.test(modes) ||
        !/^data\/(?:(?:(?:registry|guides)\/)?[a-z0-9.-]+\.json|logos\/(?:owners\.json|[a-z0-9-]+\.png))$/.test(file) ||
        file.includes("/.") || ["data/health.json", "data/site.json"].includes(file)) {
      throw new Error("Review unsupported catalog changes separately");
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const git = (...args) => execFileSync("git", args, { stdio: "pipe" });
  const sha = process.argv[2];
  if (process.env.GITHUB_EVENT_NAME !== "pull_request" || !/^[0-9a-f]{40}$/.test(sha) ||
      sha !== process.env.GITHUB_SHA || git("status", "--porcelain").length) {
    throw new Error("Expected a clean base checkout and pinned PR merge");
  }
  checkPaths(git("diff", "--raw", "--no-abbrev", "--no-renames", "-z", "HEAD", sha, "--", "data"));
  git("restore", "--source=" + sha, "--staged", "--worktree", "--", "data");
}
