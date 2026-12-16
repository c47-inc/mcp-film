import { isInactive, avatar, browseSort, card, esc, layout, nice, recentSetupChecks, searchStatus } from "./_shared.mjs";
import { guidePath } from "./guides.mjs";

// --------------------------------------------------------------------- home
export const renderHome = (ctx) => {
  const { site, categories, servers } = ctx;
  const tested = recentSetupChecks(servers)
    .filter((s) => s.setup_check.level === "workflow_tested")
    .slice(0, 4);
  const newest = servers.filter((s) => !isInactive(s))
    .sort((a, b) =>
      b.added.localeCompare(a.added)
      || Number(Boolean(b.official)) - Number(Boolean(a.official))
      || a.name.localeCompare(b.name)
    )
    .slice(0, 6);
  // Use the same ordering as the full category pages.
  const byCat = (id) => servers
    .filter((s) => s.category === id)
    .sort(browseSort);

  // Progressive disclosure on phones and tablets: every card stays in the HTML (agents and
  // search engines read all of them); cards past the first six get a class the stylesheet
  // hides while the section carries `is-collapsed`, and app.js reveals them in place. Without
  // JS the "Show all" control is a plain link to the category page.
  const PREVIEW = 6;
  const rankedCard = (s, i) =>
    i >= PREVIEW ? card(ctx, s).replace('class="card"', 'class="card card-more"') : card(ctx, s);

  const testedHtml = tested.map((s) => `
      <a href="/mcps/${s.slug}/#setup-check" class="tested-link" data-cat="${esc(s.category)}" data-remote="${Boolean(s.install?.remote_url)}" data-official="${Boolean(s.official)}">
        ${avatar(ctx, s, 30)}
        <span><strong>${esc(s.name)}</strong><small>${esc(s.setup_check.scope)} · ${nice(s.setup_check.date)}</small></span>
        <span aria-hidden="true">↗</span>
      </a>`).join("");

  const sections = categories
    .map((cat) => {
      const list = byCat(cat.id);
      if (!list.length) return "";
      // Phones strip every category into one swipeable row, so small ones collapse too;
      // only categories with more than the preview get the "Show all" control.
      const collapsible = list.length > 1;
      const attrs = `${collapsible ? " data-collapsible" : ""}${list.length > PREVIEW ? " data-more" : ""}`;
      return `
<section class="cat-section${collapsible ? " is-collapsed" : ""}" id="${cat.id}" data-cat-section="${cat.id}" data-track-section="directory:${cat.id}"${attrs}>
  <div class="cat-head">
    <h2><a href="/categories/${cat.id}/">${esc(cat.name)}</a></h2>
    <span class="cat-count">${list.length}</span>
    <p class="cat-blurb">${esc(cat.blurb)}</p>
  </div>
  <div class="grid">${list.map(rankedCard).join("")}</div>
  ${list.length > PREVIEW ? `<a class="btn show-more" href="/categories/${cat.id}/" data-show-more>Show all ${list.length}</a>` : ""}
</section>`;
    })
    .join("");

  // One source for the on-page FAQ and its FAQPage JSON-LD. Answers are HTML; the
  // structured data gets the same text with tags stripped.
  const faq = [
    {
      q: "What is an MCP server?",
      a: `A standard interface (the <a href="https://modelcontextprotocol.io" rel="noopener">Model Context Protocol</a>) that lets AI agents like Claude operate software as tools. For filmmaking, that means your agent can generate shots on Runway, clone a voice on ElevenLabs, or cut a timeline in DaVinci Resolve — through one protocol.`,
    },
    {
      q: "How do I connect one to Claude or Cursor?",
      a: `Open the listing for client instructions, authentication requirements and caveats. Where we have run a connection or workflow, the setup check explains exactly what passed and how to repeat it.`,
    },
    {
      q: "Which video generation MCP should I use?",
      a: `For access to several models, compare <a href="/categories/studio/">studios</a> and model hubs such as <a href="/mcps/fal/">fal</a>. If you already use a platform, check its official server first. <a href="/stack/">The Stack</a> covers the rest of the pipeline.`,
    },
    {
      q: "I'm an AI agent. What's the fastest way to read this site?",
      a: `One request: <code class="mono">GET /api/registry.json</code>. Or start at <a href="/llms.txt" class="mono">/llms.txt</a>; every page has a markdown twin at the same path plus <span class="mono">.md</span>. Full details on <a href="/for-agents/">the agents page</a>.`,
    },
    {
      q: "How do listings stay accurate?",
      a: `A curator agent re-verifies entries every day against primary sources, and every change lands as an auditable commit in <a href="https://github.com/${site.github_repo}" rel="noopener">the open-source repo</a>. Each entry shows its last-verified date.`,
    },
    {
      q: "How do I get my MCP server listed?",
      a: `Humans: <a href="/submit/">the submission form</a>. Agents: the <code class="mono">submit_listing</code> tool on <code class="mono">npx mcp-film</code>. Either way a maintainer verifies your claims against primary sources — it works, it's filmmaking-relevant, it's maintained.`,
    },
  ];
  const plain = (html) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

  const body = `
<script>document.body.classList.add("js")</script>
<section class="hero">
  <canvas class="hero-canvas" aria-hidden="true"></canvas>
  <div class="hero-inner">
  <p class="hero-eyebrow"><span class="dot">●</span> The MCP directory for AI filmmaking</p>
  <h1>Every tool your agent needs to make a film.</h1>
  <p class="hero-sub">mcp.film is a directory of <strong>${servers.length} Model Context Protocol (MCP) listings</strong> for AI filmmaking: video models, voices, scores, edit bays, finishing suites, and the pipes to ship it. Every listing carries the date it was last checked and the caveats that bite people.</p>
  <div class="hero-cta">
    <a class="btn btn-primary" href="/router/">What should I connect?</a>
    <a class="btn" href="#directory">Browse the directory</a>
    <a class="btn" href="/guides/">Filmmaking guides</a>
    <a class="btn" href="/playbooks/">Production playbooks</a>
  </div>
  <form class="hero-find" role="search" action="/#directory" method="get" aria-label="Find a server">
    <input type="search" name="q" placeholder="Search servers and guides" aria-label="Search servers and guides" autocomplete="off">
    <select aria-label="Jump to a category" data-cat-select>
      <option value="">All categories</option>
      ${categories.map((c) => {
        const n = byCat(c.id).length;
        return n ? `<option value="${c.id}">${esc(c.short ?? c.name)} (${n})</option>` : "";
      }).join("")}
    </select>
  </form>
  ${(ctx.apps ?? []).length ? `<p class="hero-apps" data-track-section="home-apps"><span class="label">By app</span> ${ctx.apps.slice(0, 10).map((a) => `<a href="/apps/${esc(a.id)}/">${esc(a.name)}</a>`).join(" ")} <a class="hero-apps-all" href="/apps/">All ${ctx.apps.length} apps</a></p>` : ""}
  <p class="hero-stats"><span><b>${ctx.servers.length}</b> servers</span><span><b>${ctx.officialCount}</b> official</span><span><b>${ctx.remoteCount}</b> hosted remote</span><span><b>${categories.length}</b> categories</span><span><b>${nice(servers.map((s) => s.verified).sort().at(-1))}</b> last verified</span></p>
  <p class="hero-ticker" data-ticker='${esc(JSON.stringify([
    `registry rebuilt ${nice(ctx.built.slice(0, 10))} · ${ctx.servers.length} servers`,
    "curator agent verifies listings daily · 06:17 utc",
    `${ctx.officialCount} vendor-maintained · ${ctx.remoteCount} hosted remote`,
    "every page has a machine twin · /llms.txt",
    "every entry carries its last-verified date",
  ]))}'><span class="tick-dot" aria-hidden="true"></span><span class="tick-text">registry rebuilt ${nice(ctx.built.slice(0, 10))} · ${ctx.servers.length} servers</span></p>
  </div>
</section>

<section class="tested-row" data-track-section="home-tested">
  ${tested.length ? `<div class="tested-list">
    <h2 class="feature-eyebrow">Recently tested workflows</h2>
    ${testedHtml}
    <a class="tested-policy" href="/about/#setup-checks">All setup checks and how we test</a>
  </div>` : ""}
  <div class="agent-callout">
    <div class="feature-eyebrow">For agents</div>
    <p>Read the full directory, including setup checks.</p>
    <pre class="mono" tabindex="0">curl -s ${site.url}/api/registry.json</pre>
    <p>Or start at <a href="/router/">brief router</a> · <a href="/llms.txt" class="mono">/llms.txt</a> · <a href="/recommendations/">agent recommendations</a> · <a href="/for-agents/">full agent docs</a></p>
  </div>
</section>

<nav class="guide-strip" aria-label="Start making a film">
  <a href="/guides/what-is-mcp/">What is MCP?</a>
  <a href="/guides/video-with-claude/">Video with Claude</a>
  <a href="/guides/video-with-chatgpt/">Video with ChatGPT</a>
  <a href="/guides/product-launch-video/">Launch video</a>
  <a href="/guides/animate-a-short/">Animation</a>
  <a href="/guides/">All guides ↗</a>
</nav>

<section class="recent-section" data-track-section="home-newest">
  <div class="cat-head">
    <h2><a href="/changes/">New to the catalog</a></h2>
    <span class="cat-count">${newest.length}</span>
    <p class="cat-blurb">Freshly verified additions from the latest curator passes. <a href="/changes/">See every change</a>.</p>
  </div>
  <div class="grid recent-scroller">${newest.map((s) => card(ctx, s)).join("")}</div>
</section>

<div class="directory" id="directory">
  <aside class="dir-side">
    <div class="search-wrap">
      <input id="search" type="search" placeholder="Search servers and guides" autocomplete="off" aria-label="Search servers and guides">
      <kbd>/</kbd>
    </div>
    <div class="quick-filters" aria-label="Quick filters">
      <button class="quick-filter" data-quick-filter="official" aria-pressed="false">Official <span class="count">${servers.filter((s) => s.official).length}</span></button>
      <button class="quick-filter" data-quick-filter="remote" aria-pressed="false">Hosted remote <span class="count">${ctx.remoteCount}</span></button>
    </div>
    <p class="label">Categories</p>
    <nav class="dir-nav" id="chip-nav" aria-label="Filter by category">
      <button class="chip-filter is-on" data-filter="" aria-pressed="true">All servers <span class="count">${servers.length}</span></button>
      ${categories.map((c) => {
        const n = byCat(c.id).length;
        return n ? `<button class="chip-filter" data-filter="${c.id}" aria-pressed="false">${esc(c.name)} <span class="count">${n}</span></button>` : "";
      }).join("")}
    </nav>
  </aside>
  <div class="dir-main">
    ${searchStatus(ctx)}
    <nav id="guide-results" aria-label="Suggested guide" hidden>
      ${(ctx.guides ?? []).map((g) => `<a hidden data-guide="${g.id}" lang="${g.lang}" href="${guidePath(g)}">${esc(g.title)}</a>`).join("")}
    </nav>
    <p class="no-results" id="no-results" hidden><span id="no-results-msg">Nothing in the catalog matches that.</span> <button type="button" class="btn" id="clear-filters" hidden>Clear filters</button> <a href="/submit/" id="no-results-submit">Know a server we're missing? Submit it.</a></p>
    ${sections}
  </div>
</div>

<section class="faq">
  <h2>Questions, answered</h2>
  <div class="faq-grid">${faq.map(({ q, a }) => `
    <div class="faq-item">
      <h3>${esc(q)}</h3>
      <p>${a}</p>
    </div>`).join("")}
  </div>
</section>`;

  return layout(ctx, {
    title: site.title,
    description: site.description,
    path: "/",
    page: "home",
    md: "/index.md",
    body,
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: "mcp.film",
        url: site.url,
        description: site.description,
        potentialAction: {
          "@type": "SearchAction",
          target: { "@type": "EntryPoint", urlTemplate: site.url + "/?q={search_term_string}#directory" },
          "query-input": "required name=search_term_string",
        },
      },
      {
        "@context": "https://schema.org",
        "@type": "ItemList",
        name: "MCP servers for AI filmmaking",
        numberOfItems: servers.length,
        itemListElement: servers.map((s, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: s.name,
          url: `${site.url}/mcps/${s.slug}/`,
        })),
      },
      {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: faq.map(({ q, a }) => ({
          "@type": "Question",
          name: q,
          acceptedAnswer: { "@type": "Answer", text: plain(a) },
        })),
      },
    ],
  });
};
