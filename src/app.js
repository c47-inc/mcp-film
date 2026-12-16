/* mcp.film client behavior: search/filter, copy buttons, feedback.
   Progressive enhancement only — the site is fully usable without this file. */
(() => {
  // __MCPFILM_RECOMMEND_SCORE__
  const normalizeSearch = (text) => foldSearchText(text).replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
  // Keep known phrases together so "speech to text" doesn't match "text to speech".
  // Other words can occur in any order, including across the app and capability fields.
  const searchMatcher = (query, aliases) => {
    const translated = searchQuery(query);
    if (!translated && query.trim()) return () => false;
    const words = translated.split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w && !/^(mcp|servers?)$/.test(w));
    const terms = [];
    for (let i = 0; i < words.length;) {
      const match = aliases.find(([phrase]) => phrase.every((w, j) => words[i + j] === w));
      if (match) {
        const [phrase, canonical] = match;
        terms.push([phrase.join(" "), canonical]);
        i += phrase.length;
      } else {
        terms.push([words[i++]]);
      }
    }
    return (hay) => terms.every((choices) => choices.some((term) => hay.includes(" " + term)));
  };
  const searchAliases = (pairs) => {
    const phrases = new Map();
    for (const [alias, canonical] of pairs) {
      const tag = normalizeSearch(canonical);
      phrases.set(normalizeSearch(alias), tag);
      phrases.set(tag, tag);
    }
    return [...phrases].map(([phrase, tag]) => [phrase.split(" "), tag])
      .sort(([a], [b]) => b.length - a.length);
  };
  const playbookPicks = (step, hostedOnly) =>
    (step.servers || []).filter((s) => !hostedOnly || s.remote).slice(0, 4);

  // A how-to question can have a useful answer even when no server has that name.
  // Suggest one guide separately so it never changes the directory's sort or filters.
  const guideFor = (query, guides) => {
    const q = normalizeSearch(query);
    if (!q || !guides.length) return;
    const exact = guides.find((g) => normalizeSearch(g.textContent) === q);
    if (exact) return exact;
    const id =
      /\b(storyboard(s|ing)?|shot consistency|character consistency)\b/.test(q) ? "storyboard" :
      /\b(launch video|product (demo|launch|video)|video de lanzamiento|lanzamiento de producto)\b/.test(q) ? "product-launch-video" :
      /\b(animat(e|ion|ed|ing)|animated short)\b/.test(q) ? "animate-a-short" :
      /\bblender\b/.test(q) ? "blender-mcp" :
      /\b(video|film|movie|edit|editing|cut)\b/.test(q) && /\bclaude\b/.test(q) ? "video-with-claude" :
      /\b(video|film|movie|edit|editing|cut)\b/.test(q) && /\bchat ?gpt\b/.test(q) ? "video-with-chatgpt" :
      /\b(what (is|s) (an? )?mcp|mcp (basics|for filmmaking)|que (es|e) (o )?mcp)\b|什么是 ?mcp|mcp 是什么/.test(q) ? "what-is-mcp" :
      /\b(short film|make (a )?(film|movie)|ai filmmaking|video with (ai )?agents?)\b/.test(q) ? "make-a-film" : null;
    if (!id) return;
    const lang = /\p{Script=Han}/u.test(q) ? "zh-Hans" : /\b(que es|lanzamiento|como hacer)\b/.test(q) ? "es"
      : /\b(que e|como (fazer|faco|criar)|um video)\b/.test(q) ? "pt-BR" : "en";
    const find = (language) => guides.find((g) => g.dataset.guide === id && g.lang === language);
    return find(lang) || find("en");
  };

  const ph = (event, props) => {
    if (window.posthog?.capture) window.posthog.capture(event, props);
  };
  const normalizedHost = (url) => {
    try {
      return new URL(url, location.href).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  };
  const hostMatches = (host, root) => Boolean(host && root && (host === root || host.endsWith("." + root)));
  const siteHost = normalizedHost(location.href);
  const sponsorHost = normalizedHost(document.body.dataset.sponsorUrl || "");

  // pageview (autocapture is off; we send a single clean event)
  ph("mcpfilm_pageview", { path: location.pathname, page: document.body.dataset.page });

  const currentServer = (() => {
    const node = document.getElementById("server-data");
    if (!node?.textContent) return null;
    try {
      return JSON.parse(node.textContent);
    } catch {
      return null;
    }
  })();

  if (currentServer?.slug) {
    ph("mcpfilm_server_view", {
      slug: currentServer.slug,
      category: currentServer.category,
      official: Boolean(currentServer.official),
      remote: currentServer.remote,
      featured: Boolean(currentServer.featured),
      pricing: currentServer.pricing,
      is_martini: currentServer.slug === "martini",
      path: location.pathname,
    });
  }

  // ------------------------------------------------------------- search
  const headSearch = document.querySelector(".head-search");
  headSearch?.addEventListener("submit", () => {
    ph("mcpfilm_search_submit", {
      query_len: (headSearch.elements.q.value || "").trim().length,
      page: document.body.dataset.page,
      path: location.pathname,
    });
  });
  const search = document.getElementById("search");
  const cards = [...document.querySelectorAll("[data-cat-section] .card[data-search], .remote-row[data-search]")];
  const index = new Map(cards.map((card) => [card, " " + normalizeSearch(card.dataset.search)]));
  const aliases = searchAliases(JSON.parse(document.getElementById("search-aliases")?.textContent || "[]"));
  const resultStatus = document.getElementById("search-results");
  const guideResults = document.getElementById("guide-results");
  const guides = [...document.querySelectorAll("#guide-results [data-guide]")];
  const recent = document.querySelector(".recent-section");
  const sections = [...document.querySelectorAll("[data-cat-section]")];
  const noResults = document.getElementById("no-results");
  const filters = [...document.querySelectorAll(".chip-filter")];
  const quickFilters = [...document.querySelectorAll(".quick-filter[data-quick-filter]")];
  let activeCat = "";
  const activeQuick = new Set();
  // Sections the reader expanded with "Show all". Collapse state is a class on the section,
  // separate from `card.hidden` (search/filter), so a query reveals matches past the preview
  // and "Show all" never fights the filter.
  const expanded = new WeakSet();
  const heroFind = document.querySelector(".hero-find");
  const heroQ = heroFind?.querySelector("input[name='q']");
  const catSelect = heroFind?.querySelector("[data-cat-select]");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const jumpToDirectory = () =>
    document.getElementById("directory")?.scrollIntoView({ block: "start", behavior: reducedMotion ? "auto" : "smooth" });

  const selectCategory = (id) => {
    activeCat = id;
    if (catSelect) catSelect.value = id;
    for (const b of filters) {
      const selected = b.dataset.filter === id;
      b.classList.toggle("is-on", selected);
      b.classList.remove("is-spy");
      b.setAttribute("aria-pressed", String(selected));
    }
  };
  const applyFilter = () => {
    const q = (search?.value ?? "").trim().toLowerCase();
    const filtering = Boolean(q || activeCat || activeQuick.size);
    const matches = searchMatcher(q, aliases);
    if (recent) recent.hidden = filtering;
    let shown = 0;
    for (const card of cards) {
      const hit =
        matches(index.get(card)) &&
        (!activeCat || card.dataset.cat === activeCat) &&
        (!activeQuick.has("official") || card.dataset.official === "true") &&
        (!activeQuick.has("remote") || card.dataset.remote === "true");
      card.hidden = !hit;
      if (hit) shown++;
    }
    for (const sec of sections) {
      const entries = [...sec.querySelectorAll(".card")];
      const count = entries.filter((c) => !c.hidden).length;
      sec.hidden = count === 0;
      const label = sec.querySelector(".cat-count");
      if (label) label.textContent = String(count);
      if ("collapsible" in sec.dataset) sec.classList.toggle("is-collapsed", !filtering && !expanded.has(sec));
    }
    const guide = !activeCat && !activeQuick.size && guideFor(q, guides);
    if (guideResults) {
      for (const link of guides) link.hidden = link !== guide;
      guideResults.hidden = !guide;
    }
    if (resultStatus) resultStatus.textContent = filtering
      ? `${shown} of ${cards.length} servers match${guide ? " · 1 suggested guide" : ""}` : "";
    if (noResults) {
      noResults.hidden = shown > 0 || Boolean(guide);
      const active = [
        activeQuick.has("official") && "Official",
        activeQuick.has("remote") && "Hosted remote",
        activeCat && (filters.find((b) => b.dataset.filter === activeCat)?.firstChild?.textContent.trim() || activeCat),
      ].filter(Boolean);
      noResultsMsg.textContent = active.length
        ? `Nothing matches${q ? ` "${q}"` : ""} with the ${active.join(" + ")} filter${active.length > 1 ? "s" : ""} on.`
        : defaultNoResults;
      clearFilters.hidden = !active.length;
      noResultsSubmit.hidden = active.length > 0;
    }
    clearTimeout(searchTimer);
    if (q.length >= 2) phSearchDebounced(q, shown, activeCat || null, [...activeQuick].sort(), Boolean(guide));
  };
  const noResultsMsg = document.getElementById("no-results-msg");
  const defaultNoResults = noResultsMsg?.textContent;
  const clearFilters = document.getElementById("clear-filters");
  const noResultsSubmit = document.getElementById("no-results-submit");
  clearFilters?.addEventListener("click", () => {
    selectCategory("");
    activeQuick.clear();
    quickFilters.forEach((b) => { b.classList.remove("is-on"); b.setAttribute("aria-pressed", "false"); });
    applyFilter();
    search.focus({ preventScroll: true });
  });

  // "Show all N" reveals the rest of a category in place; without JS it is a category link.
  for (const btn of document.querySelectorAll("[data-show-more]")) {
    btn.addEventListener("click", (e) => {
      const sec = btn.closest("[data-cat-section]");
      if (!sec) return;
      e.preventDefault();
      expanded.add(sec);
      sec.classList.remove("is-collapsed");
      ph("mcpfilm_show_more", { category: sec.dataset.catSection, page: document.body.dataset.page, path: location.pathname });
    });
  }

  // Hero find (phones and tablets): mirrors into #search so one filter owns the grid, and
  // takes the reader to the directory on submit or category pick.
  if (heroQ && search) {
    heroQ.addEventListener("input", () => { search.value = heroQ.value; applyFilter(); });
    search.addEventListener("input", () => { heroQ.value = search.value; });
    heroFind.addEventListener("submit", (e) => {
      e.preventDefault();
      search.value = heroQ.value;
      applyFilter();
      ph("mcpfilm_search_submit", {
        query_len: heroQ.value.trim().length,
        page: document.body.dataset.page,
        path: location.pathname,
        placement: "hero",
      });
      jumpToDirectory();
    });
  }
  catSelect?.addEventListener("change", () => {
    const target = filters.find((b) => b.dataset.filter === catSelect.value);
    if (target) target.click();
    jumpToDirectory();
  });

  let searchTimer;
  let lastNoResultSearch = "";
  const phSearchDebounced = (q, results, category, quick, guideMatch) => {
    searchTimer = setTimeout(() => {
      const props = {
        query_len: q.length,
        results,
        guide_match: guideMatch,
        category,
        quick,
        page: document.body.dataset.page,
        path: location.pathname,
      };
      ph("mcpfilm_search", props);
      if (results === 0 && !guideMatch) {
        const gapKey = JSON.stringify([q, category, quick]);
        if (gapKey !== lastNoResultSearch) {
          lastNoResultSearch = gapKey;
          ph("mcpfilm_search_no_results", props);
        }
      }
    }, 800);
  };

  if (search) {
    search.addEventListener("input", applyFilter);
    // support /?q= deep links (also the schema.org SearchAction target)
    const q = new URLSearchParams(location.search).get("q");
    if (q) { search.value = q; if (heroQ) heroQ.value = q; applyFilter(); }
    document.addEventListener("keydown", (e) => {
      if (e.key !== "/" || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target.isContentEditable || e.target.closest?.("input, textarea, select, dialog")) return;
      e.preventDefault();
      search.focus({ preventScroll: true });
      search.scrollIntoView({ block: "center", behavior: reducedMotion ? "auto" : "smooth" });
    });
  }

  for (const btn of filters) {
    btn.addEventListener("click", () => {
      selectCategory(btn.dataset.filter);
      applyFilter();
      ph("mcpfilm_filter", { category: activeCat || null, quick: [...activeQuick], results: cards.filter((c) => !c.hidden).length });
    });
  }

  for (const btn of quickFilters) {
    btn.addEventListener("click", () => {
      const key = btn.dataset.quickFilter;
      if (activeQuick.has(key)) activeQuick.delete(key);
      else activeQuick.add(key);
      btn.classList.toggle("is-on", activeQuick.has(key));
      btn.setAttribute("aria-pressed", String(activeQuick.has(key)));
      applyFilter();
      ph("mcpfilm_filter", { category: activeCat || null, quick: [...activeQuick], results: cards.filter((c) => !c.hidden).length });
    });
  }

  // -------------------------------------------------------- copy buttons
  // Clipboard API first (secure contexts, user gesture); execCommand for the rest
  // (older WebViews, some in-app browsers). Either way a polite live region says what
  // happened, and on failure the snippet is selected so a manual copy is one keystroke.
  const copyLive = document.createElement("p");
  copyLive.className = "sr-only";
  copyLive.setAttribute("aria-live", "polite");
  document.body.append(copyLive);
  const writeClipboard = async (value) => {
    // Safari needs the write to start during the click, even when the Markdown
    // is still in flight. Supply the pending text as a ClipboardItem.
    if (typeof value !== "string" && navigator.clipboard?.write && window.ClipboardItem) {
      try {
        const blob = value.then((s) => new Blob([s], { type: "text/plain" }));
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
        return true;
      } catch { /* try the plain-text path */ }
    }
    const text = typeof value === "string" ? value : await value;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* fall through */ }
    const ta = document.createElement("textarea");
    const focused = document.activeElement;
    try {
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:-1000px;left:0;opacity:0";
      (document.querySelector("dialog[open]") || document.body).append(ta);
      ta.select();
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      ta.remove();
      focused?.focus({ preventScroll: true });
    }
  };

  const manualCopy = (text) => {
    const dialog = document.createElement("dialog");
    dialog.className = "copy-dialog";
    dialog.setAttribute("aria-label", "Copy manually");
    dialog.innerHTML = '<form method="dialog"><label>Automatic copy failed. Copy the selected text manually.<textarea readonly></textarea></label><button class="btn">Close</button></form>';
    const field = dialog.querySelector("textarea");
    field.value = text;
    document.body.append(dialog);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.showModal();
    field.select();
  };

  // Use the published Markdown, including code blocks and collapsed notes.
  // For pages without a twin, or if it can't be fetched, keep the article
  // text and link targets but leave out controls and anything the reader typed.
  const pageText = async (md) => {
    const source = document.querySelector('link[rel="canonical"]')?.href;
    const withSource = (text) => source && !text.includes(`Canonical: ${source}`)
      ? `${text.trimEnd()}\n\nSource: ${source}\n` : text;
    if (md) {
      try {
        const response = await fetch(md, { mode: "same-origin", headers: { "X-MCPFilm-Copy": "page" } });
        if (response.ok) {
          const text = await response.text();
          // A static host can return an HTML error page with status 200.
          if (text.startsWith("# ")) return withSource(text);
        }
      } catch { /* offline */ }
    }
    const main = document.querySelector("main").cloneNode(true);
    main.querySelectorAll("script, style, form, input, textarea, button, dialog, .server-actions, .page-tools, .feedback, #no-results, #router-results, [hidden]").forEach((el) => el.remove());
    for (const link of main.querySelectorAll("a[href]")) {
      const href = new URL(link.getAttribute("href"), source || location.origin);
      link.replaceWith(`[${link.textContent.trim()}](${href})`);
    }
    for (const el of main.querySelectorAll("h1, h2, h3, p, li, pre")) {
      const prefix = el.tagName.startsWith("H") ? "#".repeat(Number(el.tagName[1])) + " " : "";
      el.prepend("\n", prefix);
      el.append("\n");
    }
    return withSource(main.textContent.trim().replace(/\n\s*\n/g, "\n\n"));
  };

  const pageButton = document.querySelector("[data-copy-page]");
  if (pageButton) {
    const row = pageButton.closest(".page-tools");
    const actions = document.querySelector(".server-actions");
    const trail = document.querySelector("main .crumbs, main .hero-eyebrow");
    if (actions) {
      actions.append(row);
    } else if (trail) {
      trail.before(row);
      row.prepend(trail);
    }
    row.hidden = false;
    const label = pageButton.querySelector("span");
    const idle = label.textContent;
    let reset;
    pageButton.addEventListener("click", async () => {
      if (pageButton.getAttribute("aria-busy") === "true") return;
      clearTimeout(reset);
      pageButton.setAttribute("aria-busy", "true");
      pageButton.classList.remove("is-done");
      label.textContent = "Copying…";
      const text = pageText(pageButton.dataset.copyPage);
      const copied = await writeClipboard(text);
      pageButton.removeAttribute("aria-busy");
      if (copied) {
        label.textContent = document.body.dataset.copied || "Page copied";
        pageButton.classList.add("is-done");
        copyLive.textContent = document.body.dataset.copied || "Page copied. Paste it into your assistant.";
        reset = setTimeout(() => {
          label.textContent = idle;
          pageButton.classList.remove("is-done");
        }, 1800);
        ph("mcpfilm_copy_page", { page: document.body.dataset.page, path: location.pathname, slug: currentServer?.slug || null });
      } else {
        label.textContent = idle;
        manualCopy(await text);
      }
    });
  }

  // With no dialog support, Connect remains an ordinary jump to the guide.
  const openConnect = document.querySelector("[data-connect-open]");
  const connect = document.getElementById("connect-dialog");
  if (openConnect && connect?.showModal) {
    const next = connect.querySelector(".connect-next");
    const showNext = (choice, text) => {
      // Keep the confirmation beside the chosen action on short screens.
      (choice.closest(".connect-options") || choice).after(next);
      next.textContent = text;
      next.scrollIntoView({ block: "nearest" });
    };
    const props = { slug: currentServer?.slug, page: document.body.dataset.page, path: location.pathname };
    openConnect.setAttribute("aria-haspopup", "dialog");
    openConnect.addEventListener("click", (e) => {
      e.preventDefault();
      next.textContent = "";
      connect.showModal();
      ph("mcpfilm_connect_open", props);
    });
    connect.querySelector(".connect-more").addEventListener("click", () => connect.close());
    connect.addEventListener("click", async (e) => {
      const choice = e.target.closest("[data-client]");
      if (!choice) return;
      const { client, value } = choice.dataset;
      if (!value) {
        if (client === "cursor" || client === "vscode") {
          showNext(choice, `Review the setup in ${choice.firstChild.textContent}. If the app didn’t open, use the full instructions below.`);
        }
        ph("mcpfilm_connect_action", { ...props, client, action: "open" });
        return;
      }
      if (!await writeClipboard(value)) {
        manualCopy(value);
        return;
      }
      showNext(choice, `Copied. ${choice.dataset.next}`);
      ph("mcpfilm_connect_action", { ...props, client, action: "copy" });
      // Preserve the existing setup-copy metric. A prompt isn't a configuration.
      if (client !== "assistant") {
        const copy = { ...props, kind: "connect", method: client, label: choice.firstChild.textContent, source: "connect_dialog" };
        ph("mcpfilm_copy", copy);
        ph("mcpfilm_connect", copy);
      }
    });
  }

  for (const btn of document.querySelectorAll("[data-copy]")) {
    const idle = btn.textContent;
    let reset;
    btn.addEventListener("click", async () => {
      const codeEl = btn.closest(".code-block")?.querySelector("code");
      const code = codeEl?.textContent ?? "";
      const slug = btn.dataset.copySlug || document.querySelector(".server")?.dataset.slug || null;
      const copyKind = btn.dataset.copyKind || "snippet";
      const copyMethod = btn.dataset.copyMethod || null;
      const copyLabel = btn.dataset.copyLabel || btn.closest(".code-head")?.querySelector("span")?.textContent || null;
      const props = {
        slug,
        kind: copyKind,
        method: copyMethod,
        label: copyLabel,
        page: document.body.dataset.page,
        path: location.pathname,
      };
      const copied = await writeClipboard(code);
      clearTimeout(reset);
      btn.classList.toggle("is-done", copied);
      if (copied) {
        btn.textContent = document.body.dataset.copied || "Copied";
        copyLive.textContent = document.body.dataset.copied || `Copied ${copyLabel || "snippet"} to the clipboard.`;
        ph("mcpfilm_copy", props);
        if (copyKind === "connect") ph("mcpfilm_connect", props);
      } else {
        btn.textContent = document.body.dataset.select || "Select and copy";
        copyLive.textContent = document.body.dataset.select || "Copy failed. The snippet is selected; copy it manually.";
        if (codeEl) {
          const range = document.createRange();
          range.selectNodeContents(codeEl);
          const sel = getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }
      reset = setTimeout(() => { btn.textContent = idle; btn.classList.remove("is-done"); }, copied ? 1600 : 2400);
    });
  }

  // ------------------------------------------------------------ feedback
  const fb = document.querySelector(".feedback");
  if (fb) {
    fb.querySelector(".feedback-send")?.addEventListener("click", () => {
      const text = fb.querySelector("textarea")?.value.trim();
      if (!text) return;
      const status = fb.querySelector(".feedback-done");
      // The loader's array stub can queue calls indefinitely if the SDK is blocked.
      const sdk = window.posthog;
      let queued = false;
      try {
        queued = !Array.isArray(sdk) && Boolean(sdk?.capture?.("mcpfilm_feedback", {
          slug: document.querySelector(".server")?.dataset.slug,
          text,
        }));
      } catch { /* Preserve the draft if the transport is unavailable. */ }
      if (queued) fb.querySelector("textarea").value = "";
      status.textContent = queued ? "Feedback queued. Thank you." : "Feedback is unavailable. Your text is still here to copy.";
      status.hidden = false;
    });
  }

  // ----------------------------------------------------------- brief router
  const routerNode = document.querySelector("[data-router]");
  const routerDataNode = document.getElementById("router-data");
  if (routerNode && routerDataNode?.textContent) {
    let routerData = null;
    try {
      routerData = JSON.parse(routerDataNode.textContent);
    } catch { /* static fallback remains */ }

    if (routerData) {
      const form = routerNode.querySelector(".router-form");
      const input = routerNode.querySelector("#router-brief");
      const hostedToggle = routerNode.querySelector("#router-hosted-only");
      const results = routerNode.querySelector("#router-results");
      const hayForPlaybook = (p) => [
        p.id, p.title, p.summary, p.best_for,
        ...(p.constraints || []),
        ...(p.primary_servers || []).map((s) => `${s.slug} ${s.name} ${s.tagline}`),
        ...(p.steps || []).map((step) => `${step.stage} ${step.intent} ${(step.servers || []).map((s) => `${s.slug} ${s.name} ${s.tagline}`).join(" ")}`),
      ].join(" ").toLowerCase();

      const scorePlaybooks = (brief) => {
        const words = wordsFor(brief);
        return (routerData.playbooks || [])
          .map((p, index) => {
            const hay = hayForPlaybook(p);
            const score = words.reduce((n, w) => n + (hay.includes(w) ? 1 : 0), 0);
            return { ...p, _score: score, _rank: index };
          })
          .sort((a, b) => b._score - a._score || a._rank - b._rank);
      };

      const localHref = (url) => {
        try {
          const u = new URL(url, location.origin);
          const sameSite = u.hostname === location.hostname || (u.hostname === "mcp.film" && /^(localhost|127\.0\.0\.1)$/.test(location.hostname));
          return sameSite ? `${u.pathname}${u.search}${u.hash}` : u.href;
        } catch {
          return url || "#";
        }
      };

      const node = (tag, className, text) => {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (text !== undefined) el.textContent = text;
        return el;
      };

      const link = (text, href, className) => {
        const a = node("a", className, text);
        a.href = href;
        return a;
      };

      const serverAnchor = (server) => {
        const a = link(server?.name || "Unknown server", localHref(server?.url || `/mcps/${server?.slug || ""}/`));
        if (server?.official) {
          const official = node("span", "tag tag-official", "Official");
          const wrap = document.createDocumentFragment();
          wrap.append(a, " ", official);
          if (server?.remote) wrap.append(" ", node("span", "tag", "Remote"));
          return wrap;
        }
        if (server?.remote) {
          const wrap = document.createDocumentFragment();
          wrap.append(a, " ", node("span", "tag", "Remote"));
          return wrap;
        }
        return a;
      };

      const renderPicksTable = (picks) => {
        const table = node("table", "pulse-table recommendation-table");
        table.tabIndex = 0;
        const thead = document.createElement("thead");
        thead.innerHTML = "<tr><th>Role</th><th>Server</th><th>Why</th></tr>";
        const tbody = document.createElement("tbody");
        for (const pick of picks) {
          const tr = document.createElement("tr");
          tr.append(node("td", "", pick.role || "server"));
          const serverCell = document.createElement("td");
          serverCell.append(serverAnchor(pick.server));
          tr.append(serverCell);
          tr.append(node("td", "", pick.why || pick.server?.tagline || ""));
          tbody.append(tr);
        }
        table.append(thead, tbody);
        return table;
      };

      // Submit/example/toggle paths emit immediately; the typing path emits
      // once the brief has settled, and never twice for the same text.
      let routeTrackTimer;
      let lastRoutedBrief = "";
      const trackRoute = (brief, props, track) => {
        if (track) {
          lastRoutedBrief = brief;
          ph("mcpfilm_brief_route", props);
        } else if (props.source === "typing") {
          routeTrackTimer = setTimeout(() => {
            if (brief === lastRoutedBrief) return;
            lastRoutedBrief = brief;
            ph("mcpfilm_brief_route", props);
          }, 800);
        }
      };

      const renderRoute = (brief, source = "typing", track = false) => {
        if (!results) return;
        clearTimeout(routeTrackTimer);
        const clean = String(brief || "").trim();
        const hostedOnly = Boolean(hostedToggle?.checked);
        if (!clean) {
          results.replaceChildren(node("p", "agent-hint", "Paste a brief or choose an example. The router will return the closest route, first MCP connections, matching playbook, and relevant setup links."));
          return;
        }

        const ranked = scoreRecommendations(routerData.recommendations || [], clean, hostedOnly);
        const top = ranked[0];
        if (!top) {
          const empty = node("p", "agent-hint", "No route in the directory matches this brief. Try a capability such as text-to-video in the ");
          empty.append(link("directory", "/#directory"), " or browse ", link("playbooks", "/playbooks/"), ".");
          results.replaceChildren(empty);
          trackRoute(clean, {
            source,
            hosted_only: hostedOnly,
            brief_len: clean.length,
            top_recommendation: null,
            top_score: 0,
            no_match: true,
            top_playbook: null,
            includes_martini: false,
            result_count: ranked.length,
          }, track);
          return;
        }
        const alternates = ranked.slice(1, 3);
        const playbook = (() => {
          const byId = top?.playbook?.id && (routerData.playbooks || []).find((p) => p.id === top.playbook.id);
          return byId || scorePlaybooks(clean)[0] || null;
        })();

        const shell = node("div", "router-output");
        const eyebrow = node("p", "label", hostedOnly ? "Hosted-only route" : "Recommended route");
        const h2 = node("h2", "", top?.title || "No route found");
        const summary = node("p", "router-summary", top?.summary || "Try a more specific brief.");
        shell.append(eyebrow, h2, summary);

        const tags = node("p", "recommendation-tags");
        for (const tag of top?.tags || []) tags.append(node("code", "", tag), " ");
        shell.append(tags);

        const picks = (top?.primary || []).slice(0, 7);
        if (picks.length) {
          shell.append(node("h3", "", "First MCP connections"));
          shell.append(renderPicksTable(picks));
        } else if (hostedOnly) {
          shell.append(node("p", "connect-note", "This route has no hosted primary picks after filtering. Try hosted-only stack directly or turn off hosted-only mode."));
        }

        const actions = node("p", "router-actions");
        if (top?.url) actions.append(link(hostedOnly ? "Open full route" : "Open route", localHref(top.url), "btn"));
        if (top?.playbook?.url) actions.append(link(hostedOnly ? "Open full playbook" : "Open playbook", localHref(top.playbook.url), "btn"));
        const first = picks[0]?.server;
        if (first) actions.prepend(link(`Open ${first.name}`, localHref(first.url), "btn btn-primary"));
        shell.append(actions);
        if (hostedOnly) shell.append(node("p", "connect-note", "Full routes and playbooks may also include local tools."));

        if (playbook) {
          const pb = node("div", "router-playbook");
          pb.append(node("h3", "", "Matching playbook"));
          const p = node("p", "", `${playbook.title}: ${playbook.summary}`);
          pb.append(p);
          const ol = node("ol", "playbook-steps");
          for (const step of (playbook.steps || []).slice(0, 6)) {
            const li = document.createElement("li");
            li.dataset.playbookStage = step.stage;
            li.append(node("span", "stage-num", step.stage));
            const detail = node("p", "", step.intent);
            const links = node("p", "playbook-links");
            const servers = playbookPicks(step, hostedOnly);
            if (hostedOnly && !servers.length) links.textContent = "No hosted option in this step.";
            servers.forEach((server, i) => {
              if (i) links.append(" · ");
              links.append(link(server.name, localHref(server.url)));
            });
            li.append(detail, links);
            ol.append(li);
          }
          pb.append(ol);
          shell.append(pb);
        }

        if (alternates.length) {
          const alt = node("div", "router-alternates");
          alt.append(node("h3", "", "Also consider"));
          const ul = node("ul", "agents-list");
          for (const r of alternates) {
            const li = document.createElement("li");
            li.append(link(r.title, localHref(r.url)), " — ", r.summary);
            ul.append(li);
          }
          alt.append(ul);
          shell.append(alt);
        }

        results.replaceChildren(shell);

        trackRoute(clean, {
          source,
          hosted_only: hostedOnly,
          brief_len: clean.length,
          top_recommendation: top.id,
          top_score: ranked[0]?._score ?? 0,
          top_playbook: playbook?.id || null,
          includes_martini: (top.primary || []).some((p) => p.server?.slug === "martini"),
          result_count: ranked.length,
        }, track);
      };

      let routerTimer;
      input?.addEventListener("input", () => {
        clearTimeout(routerTimer);
        clearTimeout(routeTrackTimer); // a stale brief must not report after the text changed
        routerTimer = setTimeout(() => renderRoute(input.value, "typing", false), 220);
      });
      hostedToggle?.addEventListener("change", () => { clearTimeout(routerTimer); renderRoute(input?.value, "hosted_toggle", Boolean(input?.value.trim())); });
      form?.addEventListener("submit", (e) => {
        e.preventDefault();
        clearTimeout(routerTimer);
        renderRoute(input?.value, "submit", true);
      });
      routerNode.querySelectorAll("[data-router-example]").forEach((btn) => {
        btn.addEventListener("click", () => {
          clearTimeout(routerTimer);
          if (input) input.value = btn.dataset.routerExample || "";
          renderRoute(input?.value, "example", true);
        });
      });
      const qBrief = new URLSearchParams(location.search).get("brief") || new URLSearchParams(location.search).get("q");
      if (qBrief && input) {
        input.value = qBrief;
        renderRoute(qBrief, "url", false);
      }
    }
  }

  // ------------------------------------------------------------- polish
  // Functional micro-interactions only. Everything here is progressive
  // enhancement: the static HTML (what agents read) is complete without it.
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // header earns its hairline on scroll, and publishes its real height so anchors
  // (scroll-padding-top) clear it even when the search row wraps on phones
  const head = document.querySelector(".site-head");
  if (head) {
    const onScroll = () => head.classList.toggle("is-scrolled", scrollY > 10);
    addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    const measure = () => document.documentElement.style.setProperty("--head-h", `${Math.round(head.getBoundingClientRect().height)}px`);
    addEventListener("resize", measure, { passive: true });
    measure();
  }

  // phone/tablet menu: a native <details>, so it opens without this file; here it
  // reports state to assistive tech and closes on Escape, outside tap, and navigation
  const menu = document.querySelector(".nav-menu");
  const menuToggle = menu?.querySelector("summary");
  if (menu && menuToggle) {
    const close = () => { menu.open = false; };
    const sync = () => menuToggle.setAttribute("aria-expanded", String(menu.open));
    menu.addEventListener("toggle", sync);
    sync();
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && menu.open) { close(); menuToggle.focus(); }
    });
    document.addEventListener("pointerdown", (e) => {
      if (menu.open && !menu.contains(e.target)) close();
    }, { passive: true });
    menu.querySelectorAll("a").forEach((a) => a.addEventListener("click", close));
    matchMedia("(min-width: 1180px)").addEventListener?.("change", (e) => { if (e.matches) close(); });
  }

  // hero: pointer-reactive dot grid (fine pointers only, monochrome, faint)
  const canvas = document.querySelector(".hero-canvas");
  if (canvas && !reduced && matchMedia("(pointer: fine)").matches) {
    const g = canvas.getContext("2d");
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const GAP = 26, RADIUS = 130;
    let dots = [], px = -1e4, py = -1e4, raf = null;
    // dot colour follows the stylesheet (light: near-black, dark: near-white)
    const dotColor = () => getComputedStyle(document.documentElement).getPropertyValue("--canvas-dot").trim() || "#0d0d0d";
    let fill = dotColor();
    matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => { fill = dotColor(); queue(); });
    const draw = () => {
      raf = null;
      const w = canvas.width / dpr, h = canvas.height / dpr;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      g.fillStyle = fill;
      for (const [x, y] of dots) {
        const t = Math.max(0, 1 - Math.hypot(x - px, y - py) / RADIUS);
        g.globalAlpha = 0.045 + t * 0.12;
        g.beginPath();
        g.arc(x, y, 1 + t * 0.6, 0, 7);
        g.fill();
      }
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(draw); };
    const size = () => {
      const r = canvas.getBoundingClientRect();
      canvas.width = r.width * dpr;
      canvas.height = r.height * dpr;
      dots = [];
      for (let x = GAP / 2; x < r.width; x += GAP)
        for (let y = GAP / 2; y < r.height; y += GAP) dots.push([x, y]);
      queue();
    };
    addEventListener("mousemove", (e) => {
      const r = canvas.getBoundingClientRect();
      if (e.clientY > r.bottom + RADIUS) return;
      px = e.clientX - r.left;
      py = e.clientY - r.top;
      queue();
    }, { passive: true });
    addEventListener("resize", size, { passive: true });
    size();
  }

  // hero: ops ticker — real facts from the last build, gently rotating
  const ticker = document.querySelector(".hero-ticker[data-ticker]");
  if (ticker && !reduced) {
    try {
      const items = JSON.parse(ticker.dataset.ticker);
      const txt = ticker.querySelector(".tick-text");
      let i = 0;
      if (items.length > 1 && txt) {
        setInterval(() => {
          txt.classList.add("is-fading");
          setTimeout(() => {
            i = (i + 1) % items.length;
            txt.textContent = items[i];
            txt.classList.remove("is-fading");
          }, 360);
        }, 4200);
      }
    } catch { /* ticker stays static */ }
  }

  // directory rail: scrollspy (only while no category filter is active)
  if (sections.length && filters.length && "IntersectionObserver" in window) {
    const io = new IntersectionObserver((entries) => {
      if (activeCat) return;
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const id = e.target.dataset.catSection;
        filters.forEach((b) => b.classList.toggle("is-spy", b.dataset.filter === id));
      }
    }, { rootMargin: "-15% 0px -75% 0px" });
    sections.forEach((s) => io.observe(s));
  }

  // ----------------------------------------------- impression analytics
  if ("IntersectionObserver" in window) {
    const seenServerImpressions = new WeakSet();
    const seenSponsorImpressions = new WeakSet();
    const impressionSource = (el) => el.closest("[data-track-section]")?.dataset.trackSection || null;

    const cardIo = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting || entry.intersectionRatio < 0.5) continue;
        const card = entry.target;
        if (seenServerImpressions.has(card)) continue;
        seenServerImpressions.add(card);
        cardIo.unobserve(card);

        const href = card.getAttribute("href") || "";
        const slug = href.startsWith("/mcps/") ? href.split("/")[2] : null;
        if (!slug) continue;
        ph("mcpfilm_server_impression", {
          slug,
          source_section: impressionSource(card),
          category: card.dataset.cat || null,
          official: card.dataset.official === "true",
          remote: card.dataset.remote === "true",
          is_martini: slug === "martini",
          page: document.body.dataset.page,
          path: location.pathname,
        });
      }
    }, { threshold: [0.5] });

    document.querySelectorAll(".card[href^='/mcps/'], .tested-link[href^='/mcps/']").forEach((card) => cardIo.observe(card));

    const sponsorIo = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting || entry.intersectionRatio < 0.45) continue;
        const a = entry.target;
        if (seenSponsorImpressions.has(a)) continue;
        seenSponsorImpressions.add(a);
        sponsorIo.unobserve(a);
        ph("mcpfilm_sponsor_impression", {
          sponsor: a.dataset.sponsor || document.body.dataset.sponsor || "sponsor",
          placement: a.dataset.sponsorPlacement || "host-match",
          to: normalizedHost(a.dataset.sponsorDestination || a.href),
          page: document.body.dataset.page,
          path: location.pathname,
          source_slug: currentServer?.slug || null,
          label: (a.textContent || "").trim().slice(0, 80),
        });
      }
    }, { threshold: [0.45] });

    document.querySelectorAll("[data-sponsor-click]").forEach((a) => sponsorIo.observe(a));
  }

  // --------------------------------------------- outbound + detail signal
  // Playbooks and recommendations have both an anchor on the index (/playbooks/#id)
  // and their own page (/playbooks/id/); both count as opening that item.
  const collectionId = (href, base) => {
    if (!href?.startsWith(base)) return null;
    const rest = href.slice(base.length);
    if (rest.startsWith("#")) return rest.slice(1).split(/[?/]/)[0] || null;
    const id = rest.split(/[/?#.]/)[0];
    return id || null;
  };
  const externalIntentAt = new WeakMap();
  const captureExternalLink = (a, trigger) => {
    const from = location.pathname;
    const to = a.dataset.sponsorDestination || a.href;
    const linkHost = normalizedHost(to);
    const sponsor = a.dataset.sponsor || (hostMatches(linkHost, sponsorHost) ? document.body.dataset.sponsor : "");
    if (a.dataset.sponsorClick || sponsor) {
      ph("mcpfilm_sponsor_click", {
        sponsor: sponsor || document.body.dataset.sponsor || "sponsor",
        placement: a.dataset.sponsorPlacement || "host-match",
        to: linkHost,
        from,
        trigger,
        page: document.body.dataset.page,
        source_slug: document.querySelector(".server")?.dataset.slug || null,
        label: (a.textContent || "").trim().slice(0, 80),
      });
    }
    ph("mcpfilm_outbound", { to: linkHost, from, trigger });
    externalIntentAt.set(a, Date.now());
  };

  document.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const a = e.target.closest("a[href]");
    if (!a) return;
    const to = a.href;
    const linkHost = normalizedHost(to);
    const isExternal = /^https?:\/\//.test(to) && linkHost && linkHost !== siteHost;
    if (isExternal || a.dataset.sponsorClick) captureExternalLink(a, "pointerdown");
  }, { passive: true });

  document.addEventListener("click", (e) => {
    const a = e.target.closest("a[href]");
    if (!a) return;
    const href = a.getAttribute("href");
    const from = location.pathname;
    const to = a.href;
    const linkHost = normalizedHost(to);
    const isExternal = /^https?:\/\//.test(to) && linkHost && linkHost !== siteHost;
    if (isExternal || a.dataset.sponsorClick) {
      const captured = Date.now() - (externalIntentAt.get(a) || 0) < 1500;
      if (!captured) captureExternalLink(a, "click");
    } else if (href.startsWith("/capabilities/") && href !== "/capabilities/") {
      const capability = href.split("/")[2]?.replace(/\.md$/, "") || null;
      if (capability) ph("mcpfilm_open_capability", { capability, from });
    } else if (collectionId(href, "/playbooks/")) {
      ph("mcpfilm_open_playbook", { playbook: collectionId(href, "/playbooks/"), from });
    } else if (collectionId(href, "/recommendations/")) {
      ph("mcpfilm_open_recommendation", { recommendation: collectionId(href, "/recommendations/"), from });
    } else if (href.startsWith("/mcps/")) {
      const slug = href.split("/")[2];
      const playbook = a.closest(".playbook")?.dataset.playbook || null;
      const playbookSection = a.closest("[data-playbook-section]")?.dataset.playbookSection || null;
      const playbookStage = a.closest("[data-playbook-stage]")?.dataset.playbookStage || null;
      const recommendation = a.closest(".recommendation")?.id || null;
      const sourceSection = a.closest("[data-track-section]")?.dataset.trackSection || null;
      ph("mcpfilm_open_server", {
        slug,
        from,
        source_section: sourceSection,
        playbook,
        playbook_section: playbookSection,
        playbook_stage: playbookStage,
        recommendation,
      });
      if (playbook) {
        ph("mcpfilm_playbook_server", {
          slug,
          playbook,
          section: playbookSection,
          stage: playbookStage,
        });
      }
      if (recommendation) {
        ph("mcpfilm_recommendation_server", { slug, recommendation });
      }
      if (sourceSection?.startsWith("capability:")) {
        ph("mcpfilm_capability_server", { slug, capability: sourceSection.slice("capability:".length) });
      }
    }
  });
})();
