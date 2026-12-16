// A lead for a maintainer is not evidence of a successful setup. This job can
// neither change verification dates nor publish text returned by a vendor.
import fs from "node:fs";
import { pathToFileURL } from "node:url";

function repository(entry) {
  const pair = /^https:\/\/github\.com\/([a-z0-9-]+)\/([a-z0-9_.-]+)(?:[/?#]|$)/i.exec(entry.links?.repo);
  if (!pair || !/[a-z0-9]/i.test(pair[2])) return null;
  return pair[1] + "/" + pair[2].replace(/\.git$/i, "");
}

async function github(path) {
  const headers = { Accept: "application/vnd.github+json" };
  if (process.env.GH_TOKEN) headers.Authorization = "Bearer " + process.env.GH_TOKEN;
  // Never fetch a vendor-controlled URL or forward a token on redirect.
  return fetch("https://api.github.com" + path, {
    headers, redirect: "manual", signal: AbortSignal.timeout(12_000),
  });
}

export async function review(entries, health, request = github, now = new Date()) {
  const failing = ({ slug }) => [health.endpoints[slug], health.packages[slug]]
    .some(result => result?.consecutive_failures >= 3);
  const queue = entries.filter(e => !e.status && /^[a-z0-9-]{1,80}$/.test(e.slug))
    .sort((a, b) => Number(failing(b)) - Number(failing(a)) ||
      a.verified.localeCompare(b.verified) || a.slug.localeCompare(b.slug));
  const lines = ["## Catalog review", ""];
  for (const entry of queue.slice(0, 3)) {
    const repo = repository(entry);
    let hint = "Check the vendor documentation";
    if (repo) {
      const response = await request("/repos/" + repo);
      if (response.status === 404) hint = "Recheck repository access";
      else if ([301, 302, 307, 308].includes(response.status)) hint = "Check the repository move";
      else if (response.ok) {
        const info = await response.json();
        if (info.archived || info.disabled) hint = "Check project status";
        else if (info.pushed_at?.slice(0, 10) > entry.verified) hint = "Review upstream changes";
        else hint = "Check setup instructions against current documentation";
      } else throw new Error("Repository check unavailable");
    }
    lines.push(`- [${entry.slug}](https://mcp.film/mcps/${entry.slug}/) — ${failing(entry) ? "Repeated probe failures. " : ""}${hint}.`);
  }

  // Link to a fixed search, never to an unreviewed project supplied by a search result.
  const since = new Date(now.getTime() - 7 * 86400000).toISOString().slice(0, 10);
  const query = encodeURIComponent(`mcp video in:name,description created:>=${since} archived:false fork:false`);
  const response = await request("/search/repositories?q=" + query + "&per_page=30");
  if (!response.ok) throw new Error("Discovery unavailable");
  const known = new Set(entries.map(e => repository(e)?.toLowerCase()).filter(Boolean));
  const { items } = await response.json();
  if (items.some(item => item.private === false && item.full_name && !known.has(item.full_name.toLowerCase()))) {
    lines.push("", `[Review new repository candidates](https://github.com/search?type=repositories&q=${query}).`);
  }
  return lines.join("\n") + "\n";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
  const entries = fs.readdirSync("data/registry").filter(name => name.endsWith(".json"))
    .flatMap(name => read("data/registry/" + name));
  const summary = await review(entries, read("data/health.json"));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  else process.stdout.write(summary);
}
