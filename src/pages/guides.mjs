import { breadcrumbLd, esc, layout, organizationLd } from "./_shared.mjs";
import { renderGuideDiagram } from "./guide-diagram.mjs";

const labels = {
  en: {
    language: "English", guides: "Guides", need: "Before you start",
    prompt: "Try this prompt", check: "Check the result", links: "Next steps", sources: "Sources",
    copy: "Copy", copied: "Copied", select: "Select and copy", page: "Copy page for LLM",
    search: "Search servers", menu: "Menu", submit: "Submit", directory: "Directory",
    about: "About", languages: "Languages", steps: "Step by step",
  },
  "pt-BR": {
    language: "Português (Brasil)", guides: "Guias", need: "Antes de começar",
    prompt: "Teste este prompt", check: "Confira o resultado", links: "Próximos passos", sources: "Fontes",
    copy: "Copiar", copied: "Copiado", select: "Selecione e copie", page: "Copiar página para a IA",
    search: "Buscar servidores", menu: "Menu", submit: "Sugerir", directory: "Diretório",
    about: "Sobre", languages: "Idiomas", steps: "Passo a passo",
  },
  "zh-Hans": {
    language: "简体中文", guides: "教程", need: "开始之前",
    prompt: "试试这段提示词", check: "核对结果", links: "下一步", sources: "参考资料",
    copy: "复制", copied: "已复制", select: "请选中并复制", page: "复制本页给 AI",
    search: "搜索服务器", menu: "菜单", submit: "提交", directory: "目录",
    about: "关于本站", languages: "语言", steps: "操作步骤",
  },
  es: {
    language: "Español", guides: "Guías", need: "Antes de empezar",
    prompt: "Prueba esta instrucción", check: "Comprueba el resultado", links: "Siguientes pasos", sources: "Fuentes",
    copy: "Copiar", copied: "Copiado", select: "Selecciona y copia", page: "Copiar página para la IA",
    search: "Buscar servidores", menu: "Menú", submit: "Proponer", directory: "Directorio",
    about: "Acerca de", languages: "Idiomas", steps: "Paso a paso",
  },
};

export const guidePath = ({ lang, id }) => `${lang === "en" ? "" : "/" + lang.toLowerCase()}/guides/${id}/`;
const mdPath = (g) => guidePath(g).slice(0, -1) + ".md";
const english = (ctx) => ctx.guides.filter((g) => g.lang === "en");
const variants = (ctx, g) => ctx.guides.filter((other) => other.id === g.id);
const pageFor = (ctx, g, link) => {
  const alt = ctx.guides.find((o) => o.lang === g.lang && link.path === `/guides/${o.id}/`);
  return alt ? guidePath(alt) : link.path;
};
export const guideDoc = (ctx) => ({
  name: "mcp.film guides",
  updated: ctx.built,
  guides: ctx.guides.map((g) => ({
    id: g.id, lang: g.lang, title: g.title, description: g.description, answer: g.answer, need: g.need,
    caption: g.caption, flow: g.flow.map(({ label, detail }) => ({ label, detail })),
    steps: g.steps.map(({ title, text, code }) => ({ title, text, ...(code ? { code } : {}) })),
    prompt: g.prompt, check: g.check, sources: g.sources.map(({ label, url }) => ({ label, url })),
    ...(g.exercise ? { exercise: {
      title: g.exercise.title, text: g.exercise.text,
      links: g.exercise.links.map(({ label, url, lang }) => ({ label, url, ...(lang ? { lang } : {}) })),
    } } : {}),
    url: ctx.site.url + guidePath(g), markdown: ctx.site.url + mdPath(g),
    links: g.links.map((l) => ({ label: l.label, path: pageFor(ctx, g, l) })),
  })),
});

export function validateGuides(guides, servers) {
  const errors = [];
  const keys = new Set();
  const text = (v) => typeof v === "string" && v.trim().length > 0;
  const rows = (list, test) => Array.isArray(list) && list.length && list.every((row) => row && test(row));
  const externalLink = (l) => text(l.label) && /^https:\/\/[^\s]+$/.test(l.url) && URL.canParse(l.url);
  for (const g of guides) {
    const key = `${g?.lang}/${g?.id}`;
    const error = (reason) => errors.push(`guides/${key}: ${reason}`);
    if (!g || !text(g.id) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(g.id) || !Object.hasOwn(labels, g.lang) || keys.has(key)) {
      error("invalid or duplicate guide ID and language");
      continue;
    }
    keys.add(key);
    if (!["title", "description", "answer", "need", "caption", "prompt", "check"].every((k) => text(g[k]))
      || g.description.length > 155) error("required text missing or description exceeds 155 characters");
    if (!rows(g.flow, (x) => text(x.label) && text(x.detail)) || g.flow.length < 3 || g.flow.length > 5) error("expected 3–5 diagram nodes");
    if (!rows(g.steps, (s) => text(s.title) && text(s.text) && (s.code === undefined || text(s.code)))) error("invalid step");
    if (!rows(g.sources, externalLink)) error("invalid source");
    const ex = g.exercise;
    if (ex !== undefined && (!text(ex?.title) || !text(ex.text)
      || !rows(ex.links, (l) => externalLink(l) && (l.lang === undefined || /^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(l.lang))))) {
      error("invalid follow-up exercise or tutorial link");
    }
    if (!rows(g.links, (l) => text(l.label) && /^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*\/$/.test(l.path))) error("invalid related links");
    else for (const { path } of g.links) {
      const slug = path.match(/^\/mcps\/([^/]+)\/$/)?.[1];
      if (slug && !servers.some((s) => s.slug === slug && !s.status)) error(`inactive or missing server ${slug}`);
    }
    const original = guides.find((o) => o?.id === g.id && o.lang === "en");
    if (!original) error("missing English version");
    const commands = (entry) => JSON.stringify(entry.steps?.flatMap?.((s) => s?.code || []) ?? []);
    if (original && commands(original) !== commands(g)) error("translated commands differ from the original");
  }
  return errors;
}

const related = (ctx, path) => (ctx.guides ?? []).filter((g) => g.links.some((l) => l.path === path));
export const relatedGuidesHtml = (ctx, path) => {
  const items = related(ctx, path);
  return items.length ? `<div class="related-guides">
    <h2>Step-by-step guides</h2>
    ${items.map((g) => `<a lang="${g.lang}" href="${guidePath(g)}">${esc(g.title)}</a>`).join("")}
  </div>` : "";
};
export const relatedGuidesMd = (ctx, path) => related(ctx, path).map((g) =>
  `- [${g.title}](${ctx.site.url}${mdPath(g)}) (${g.lang})`);

const languageLinks = (ctx, guide) => variants(ctx, guide).map((v) =>
  `<a lang="${v.lang}" hreflang="${v.lang}" href="${guidePath(v)}"${guide.lang === v.lang ? ' aria-current="page"' : ""}>${labels[v.lang].language}</a>`).join("");

export function renderGuides(ctx) {
  const items = english(ctx);
  return layout(ctx, {
    title: "AI filmmaking guides for Claude, ChatGPT and MCP | mcp.film",
    description: "Connect an editor, storyboard a short or make a product launch video with an AI assistant. Each guide includes a prompt and a way to check the result.",
    page: "guides", path: "/guides/", md: "/guides.md",
    body: `<section class="page-head">
      <p class="crumbs"><a href="/">mcp.film</a> / Guides</p>
      <h1>AI filmmaking guides</h1>
      <p class="hero-sub">Start with a question. Follow the steps, copy the prompt and check the result before spending credits or changing a project.</p>
    </section>
    <ol class="guide-list">${items.map((g) => {
      const translations = variants(ctx, g).filter((v) => v.lang !== g.lang);
      return `<li>
        <a href="${guidePath(g)}"><h2>${esc(g.title)}</h2><p>${esc(g.description)}</p></a>
        ${translations.length ? `<div class="guide-langs">${translations.map((v) =>
          `<a lang="${v.lang}" hreflang="${v.lang}" href="${guidePath(v)}" aria-label="${labels[v.lang].language} · ${esc(v.title)}">${labels[v.lang].language}</a>`
        ).join("")}</div>` : ""}
      </li>`;
    }).join("")}</ol>`,
    jsonLd: [{
      "@context": "https://schema.org", "@type": "ItemList", name: "AI filmmaking guides",
      itemListElement: items.map((g, i) => ({ "@type": "ListItem", position: i + 1, name: g.title, url: ctx.site.url + guidePath(g) })),
    }],
  });
}

export const renderGuidesMd = (ctx) => [
  "# AI filmmaking guides", "",
  `[Guide data](${ctx.site.url}/api/guides.json) · MCP tool: \`get_film_guide\``, "",
  ...ctx.guides.map((g) => `- [${g.title}](${ctx.site.url}${mdPath(g)}) (${g.lang}) — ${g.description}`), "",
].join("\n");

export function renderGuide(ctx, g) {
  const t = labels[g.lang];
  const path = guidePath(g);
  const url = ctx.site.url + path;
  const versions = variants(ctx, g);
  const block = (text, label, kind) => `<div class="code-block">
    <div class="code-head"><span>${esc(label)}</span><button class="copy-btn" type="button" data-copy data-copy-kind="${kind}" data-copy-label="${esc(label)}">${t.copy}</button></div>
    <pre tabindex="0"><code>${esc(text)}</code></pre></div>`;
  const ex = g.exercise;
  const exercise = ex ? `<section class="guide-exercise">
    <h2>${esc(ex.title)}</h2><p>${esc(ex.text)}</p>
    <ul>${ex.links.map(({ label, url, lang }) => `<li><a href="${esc(url)}" rel="noopener"${
      lang ? ` lang="${esc(lang)}" hreflang="${esc(lang)}"` : ""}><bdi>${esc(label)}</bdi> <span aria-hidden="true">↗</span></a></li>`).join("")}</ul>
  </section>` : "";
  return layout(ctx, {
    title: g.title + " | mcp.film", description: g.description, page: "guide", path, md: mdPath(g),
    lang: g.lang, ui: t, alternates: versions.length > 1 ? versions.map((v) => ({ lang: v.lang, path: guidePath(v) })) : [],
    body: `<article class="guide">
      <header class="page-head">
        <p class="crumbs"><a href="/">mcp.film</a> / <a href="/guides/">${t.guides}</a></p>
        ${versions.length > 1 ? `<nav class="guide-langs" aria-label="${t.languages}">${languageLinks(ctx, g)}</nav>` : ""}
        <h1>${esc(g.title)}</h1>
        <p class="hero-sub">${esc(g.answer)}</p>
      </header>
      ${renderGuideDiagram(g)}
      <div class="guide-body">
        <div>
          <h2>${t.need}</h2><p>${esc(g.need)}</p>
          <ol class="guide-steps" aria-label="${t.steps}">${g.steps.map((s, i) => `<li id="step-${i + 1}">
            <h2>${esc(s.title)}</h2><p>${esc(s.text)}</p>
            ${s.code ? block(s.code, "Terminal", "guide-command") : ""}</li>`).join("")}
          </ol>
          <div id="prompt">${block(g.prompt, t.prompt, "guide-prompt")}</div>
          <h2 id="check">${t.check}</h2><p>${esc(g.check)}</p>
          ${exercise}
        </div>
        <aside>
          <h2>${t.links}</h2><ul>${g.links.map((l) => `<li><a href="${pageFor(ctx, g, l)}">${esc(l.label)}</a></li>`).join("")}</ul>
          <h2>${t.sources}</h2><ul>${g.sources.map((l) => `<li><a href="${esc(l.url)}" rel="noopener">${esc(l.label)} ↗</a></li>`).join("")}</ul>
          <a href="${mdPath(g)}" class="mono">Markdown ↗</a>
        </aside>
      </div>
    </article>`,
    jsonLd: [{
      "@context": "https://schema.org", "@type": "Article", headline: g.title,
      description: g.description, inLanguage: g.lang, url, mainEntityOfPage: url,
      author: organizationLd(ctx), citation: g.sources.map((s) => s.url),
      articleSection: g.steps.map((s) => s.title),
    }, breadcrumbLd(ctx, [{name: t.guides, item: ctx.site.url + "/guides/"}, {name: g.title, item: url}])],
  });
}

export function renderGuideMd(ctx, g) {
  const t = labels[g.lang];
  return [
    `# ${g.title}`, "", g.answer, "", `Canonical: ${ctx.site.url}${guidePath(g)}`, "",
    `## ${g.caption}`, "", ...g.flow.map((n, i) => `${i + 1}. **${n.label}** — ${n.detail}`), "",
    `## ${t.need}`, "", g.need, "",
    ...g.steps.flatMap((s, i) => [`## ${i + 1}. ${s.title}`, "", s.text, "", ...(s.code ? ["```sh", s.code, "```", ""] : [])]),
    `## ${t.prompt}`, "", g.prompt, "", `## ${t.check}`, "", g.check, "",
    ...(g.exercise ? [`## ${g.exercise.title}`, "", g.exercise.text, "",
      ...g.exercise.links.map((l) => `- [${l.label}](${l.url})`), ""] : []),
    `## ${t.links}`, "", ...g.links.map((l) => `- [${l.label}](${ctx.site.url}${pageFor(ctx, g, l)})`), "",
    `## ${t.sources}`, "", ...g.sources.map((l) => `- [${l.label}](${l.url})`), "",
    ...variants(ctx, g).map((v) => `[${labels[v.lang].language}](${ctx.site.url}${mdPath(v)})`), "",
  ].join("\n");
}
