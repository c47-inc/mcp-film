import { renderServerMd } from "./server.mjs";
import { renderStackMd } from "./stack.mjs";
import { renderRecommendationsMd } from "./recommendations.mjs";
import { renderRouterMd } from "./router.mjs";
import { browseSort } from "./_shared.mjs";

// ----------------------------------------------------------- llms.txt et al
export const renderLlmsTxt = (ctx) => {
  const { site, servers, categories } = ctx;
  const lines = [
    "# mcp.film",
    "",
    `> ${site.description}`,
    "",
    `${servers.length} listings across ${categories.length} categories, including retired servers. For Markdown, replace the trailing slash with .md, use /index.md for the homepage, or request a page with \`Accept: text/markdown\`. Links below are relative to ${site.url}.`,
    "",
    `${site.sponsor.blurb} See the [editorial policy and setup checks](/about.md) and [source data](https://github.com/${site.github_repo}).`,
    "",
    "## Decide",
    "",
    `1. Route the brief with [/router.md](/router.md) or \`recommend_film_mcps\` on the hosted directory (\`claude mcp add --transport http mcp-film ${site.url}/mcp\`).`,
    "2. Apply constraints: one creative app (DaVinci Resolve, Blender, After Effects, Cinema 4D…) → [/apps.md](/apps.md), every option for that app with official/community, local/hosted, versions and a pick where the data supports one; hosted-only runtime → [/remotes.md](/remotes.md); client shape → [/clients.md](/clients.md); one capability → `/api/capabilities/{capability}.json`; freshness and stale entries → [/pulse.md](/pulse.md); what changed lately → [/changes.md](/changes.md).",
    `3. Check the listing for setup steps, the tested version and limitations before connecting. [/playbooks.md](/playbooks.md) has whole stacks and client-specific instructions.`,
    "",
    "- [Filmmaking guides](/guides.md) · [JSON](/api/guides.json) · `get_film_guide`. Start with [MCP basics](/guides/what-is-mcp.md), [Claude](/guides/video-with-claude.md), [ChatGPT](/guides/video-with-chatgpt.md) or [a short film](/guides/make-a-film.md).",
    "",
    "## Setup links",
    "",
    "- [Full registry JSON](/api/registry.json): every server, structured",
    `- Hosted MCP endpoint: ${site.url}/mcp (Streamable HTTP, no auth; GET describes, POST is JSON-RPC 2.0)`,
    "- [Client setup profiles](/clients.md) · [Hosted remotes](/remotes.md) · [Capability index](/api/capabilities.json) · [MCP by creative app](/apps.md) ([JSON](/api/apps.json))",
    "- [Production playbooks](/playbooks.md) · [Agent recommendations](/recommendations.md) · [The AI Film Stack](/stack.md)",
    "- [Agent access guide](/for-agents.md): all machine surfaces · [MCP Registry API](/v0.1/servers)",
    "- [Comparisons](/compare.md): head-to-heads such as official vs community servers, with verdicts written from the listing data · [Glossary](/glossary.md): MCP and filmmaking terms",
    "",
    "## Servers",
    "",
    "Official servers are vendor-maintained. Hosted servers have a remote endpoint. Skip dead, archived and deprecated listings when planning a new setup. Each listing includes caveats.",
    "",
    ...categories.flatMap((cat) => {
      const list = servers.filter((s) => s.category === cat.id).sort(browseSort);
      return list.length ? [`### ${cat.name}`, "", ...list.map((s) => `- ${llmsServerLine(s)}`), ""] : [];
    }),
    "## Optional",
    "",
    "- [Whole directory inline](/llms-full.txt): every listing in full, plus the stack, router and recommendations guides",
    "- [Directory index](/index.md): categories overview",
    "- JSON twins: [pulse](/api/pulse.json) · [remotes](/api/remotes.json) · [client profiles](/api/client-profiles.json) · [playbooks](/api/playbooks.json) · [recommendations](/api/recommendations.json) · [MCP Registry](/api/mcp-registry.json)",
    "- [Capability pages](/capabilities.md) · [Submit a server](/submit.md) · [New listings feed](/feed.xml) · [Changes feed](/changes.xml)",
  ];
  return lines.join("\n") + "\n";
};

// Keep status markers visible in both indexes before an agent opens a listing.
const llmsServerLine = (s, origin = "") => {
  const markers = [
    s.official ? "official" : null,
    s.install?.remote_url ? "hosted" : null,
    typeof s.status === "string" && s.status && s.status !== "active" ? s.status : null,
  ].filter(Boolean);
  return `[${s.name}](${origin}/mcps/${s.slug}.md)${markers.length ? ` (${markers.join(", ")})` : ""}: ${s.tagline}`;
};

export const renderLlmsFull = (ctx) => {
  const head = [
    "# mcp.film — full directory",
    "",
    `> ${ctx.site.description}`,
    "",
    `Generated ${ctx.built}. ${ctx.servers.length} servers. Canonical JSON: ${ctx.site.url}/api/registry.json`,
    "",
    "---",
    "",
  ].join("\n");
  const body = ctx.servers.map((s) => renderServerMd(ctx, s, { faq: false })).join("\n---\n\n");
  return head + body + "\n---\n\n" + renderStackMd(ctx) + "\n---\n\n" + renderRouterMd(ctx) + "\n---\n\n" + renderRecommendationsMd(ctx);
};

export const renderIndexMd = (ctx) => {
  const lines = [
    "# mcp.film — directory index",
    "",
    `> ${ctx.site.tagline}`,
    "",
  ];
  for (const cat of ctx.categories) {
    const list = ctx.servers.filter((s) => s.category === cat.id).sort(browseSort);
    if (!list.length) continue;
    lines.push(`## ${cat.name}`, "", cat.blurb, "");
    for (const s of list) lines.push(`- ${llmsServerLine(s, ctx.site.url)}`);
    lines.push("");
  }
  lines.push("## Capability routes", "", `[All capabilities](${ctx.site.url}/capabilities.md)`, "");
  for (const c of ctx.capabilityPages.slice(0, 40)) {
    lines.push(`- [${c.capability}](${ctx.site.url}/capabilities/${c.capability}.md): ${c.count} servers (${c.official} official, ${c.remote} hosted remote)`);
  }
  lines.push("");
  return lines.join("\n") + "\n";
};
