#!/usr/bin/env node
// Unit fixtures for the install-snippet generators and the composed meta description.
// These are the strings people paste into terminals; a wrong one costs a reader an afternoon.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import {
  cleanAnalyticsEvent, posthogSnippet, caveatsFor, claudeCodeCmd, cmdLike, cursorConfig, desktopConfig, installerSubcommand,
  isInactive, remoteTransport, sentences, serverDescription, statusLabel, verificationStatus,
} from "../src/pages/_shared.mjs";
import { STACK_CLIENTS, stackInstallScript } from "../packages/mcp-server/core.mjs";
import { siteConfigFor } from "../src/pages/stack-script.mjs";
import { appLinks } from "../src/pages/connect.mjs";
import { serverFaq } from "../src/pages/server-faq.mjs";
import { renderCategory } from "../src/pages/category.mjs";
import { renderHome } from "../src/pages/home.mjs";
import { guideDoc, validateGuides } from "../src/pages/guides.mjs";
import { renderGuideDiagram } from "../src/pages/guide-diagram.mjs";
import { renderRemotes } from "../src/pages/remotes.mjs";

// Widths and mobile offsets must represent the same edit, in every language.
{
  const flow = ["0–2 s", "2–6 s", "6–11 s", "11–15 s"].map((label) => ({ label, detail: "A & B" }));
  const g = { id: "product-launch-video", caption: "<Example>", flow };
  const html = renderGuideDiagram(g);
  assert.match(html, /--cols:2fr 4fr 5fr 4fr;--total:15/);
  assert.deepEqual([...html.matchAll(/--start:(\d+);--dur:(\d+)/g)].map((m) => m.slice(1)),
    [["0", "2"], ["2", "4"], ["6", "5"], ["11", "4"]]);
  assert.match(html, /&lt;Example&gt;/);
  assert.match(html, /A &amp; B/);
  assert.equal((html.match(/<svg [^>]*aria-hidden="true"/g) ?? []).length, flow.length);
  for (const label of ["1–6 s", "2–1 s", "2–6 min", "Cut"]) {
    const broken = flow.with(1, { ...flow[1], label });
    assert.doesNotMatch(renderGuideDiagram({ ...g, flow: broken }), /gf-timed|--dur:/);
  }
}

// Further reading is optional. Only public fields go into agent responses.
{
  const [base] = JSON.parse(readFileSync(new URL("../data/guides/basics.json", import.meta.url), "utf8"));
  const link = { label: "English", url: "https://example.org/lesson", lang: "en" };
  const exercise = { title: "Review the cut", text: "Check both frames.", links: [link] };
  const g = { ...base, exercise };
  assert.deepEqual(validateGuides([g], []), []);
  for (const bad of [null, { ...exercise, links: [] }, ...[
    { url: "/lesson" }, { url: "http://example.org/lesson" }, { lang: "en/US" }, { label: "" },
  ].map((fields) => ({ ...exercise, links: [{ ...link, ...fields }] }))]) {
    assert.ok(validateGuides([{ ...g, exercise: bad }], []).some((v) => v.includes("exercise")));
  }
  const extra = { ...exercise, draft: "fixture", links: [{ ...link, extra: "fixture" }] };
  const ctx = { site: { url: "https://example.org" }, guides: [{ ...g, exercise: extra }] };
  assert.deepEqual(guideDoc(ctx).guides[0].exercise, exercise);
}

// Exercise the actual SDK hook the page emits, including persisted first-touch fields.
{
  const snippet = posthogSnippet({ url: "https://example.org", analytics: { posthog_key: "fixture", posthog_host: "https://example.org" } });
  const init = (origin) => vm.runInNewContext(snippet.slice(snippet.indexOf("if (location.origin"), snippet.lastIndexOf("</script>")),
    { location: { origin }, posthog: { init: (_, options) => options } });
  assert.equal(init("http://localhost:4173"), undefined);
  assert.equal(init("https://preview.example.org"), undefined);
  const config = init("https://example.org");
  assert.equal(config.disable_session_recording, true);
  assert.equal(config.before_send.toString(), cleanAnalyticsEvent.toString());
  const url = "https://example.org/?q=canary#canary";
  const event = {
    properties: {
      $current_url: url, $referrer: url, $initial_current_url: url,
      $search_keyword: "canary", $set: { $initial_referrer: url },
      brief: "canary", brief_terms: ["canary"], query: "canary", snippet: "canary", query_len: 6, results: 2,
    },
    $set_once: { $initial_landing_page: url, $initial_utm_term: "canary" },
  };
  const safe = config.before_send(event);
  assert.ok(!JSON.stringify(safe).includes("canary"));
  assert.equal(safe.properties.$current_url, "https://example.org/");
  assert.equal(safe.properties.results, 2);
  assert.equal(safe.properties.query_len, 6);
}

// A disabled SDK, loading stub, opt-out or exception must leave the draft intact.
{
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  const handler = app.slice(app.indexOf("  const fb ="), app.indexOf("  const routerNode ="));
  const attempt = (posthog) => {
    const field = { value: "Draft" };
    const status = { hidden: true };
    let send;
    const button = { addEventListener: (_, fn) => { send = fn; } };
    const fb = { querySelector: (s) => ({ textarea: field, ".feedback-done": status, ".feedback-send": button })[s] };
    vm.runInNewContext(handler, { window: { posthog }, document: { querySelector: (s) => s === ".feedback" ? fb : null } });
    send();
    assert.equal(status.hidden, false);
    return field.value;
  };
  for (const sdk of [undefined, {}, Object.assign([], { capture: () => true }), { capture: () => undefined },
    { capture: () => { throw Error("disabled"); } }]) assert.equal(attempt(sdk), "Draft");
  assert.equal(attempt({ capture: (name, data) => name === "mcpfilm_feedback" && data.text === "Draft" }), "");
}

const base = (over = {}) => ({
  slug: "fixture",
  name: "Fixture MCP",
  vendor: "Fixture Inc",
  official: true,
  tagline: "Generates fixtures.",
  description: "First sentence of the description. Second sentence.",
  install: { claude_code: null, remote_url: null, stdio_command: null },
  auth: { type: "none", env_var: null, key_url: null },
  pricing: "free",
  verified: "2026-10-26",
  added: "2026-06-11",
  ...over,
});

// Exercise the client helpers on the search data emitted by all three templates.
{
  const shared = readFileSync(new URL("../packages/mcp-server/recommend-score.mjs", import.meta.url), "utf8").replace(/^export /gm, "");
  const src = readFileSync(new URL("../src/app.js", import.meta.url), "utf8")
    .replace("// __MCPFILM_RECOMMEND_SCORE__", () => shared);
  const browser = vm.runInNewContext(`${src.slice(0, src.indexOf("  const ph ="))}
    return { normalizeSearch, searchAliases, searchMatcher, playbookPicks, guideFor };
  })();`);
  const cat = { id: "audio", name: "Audio", start_here: "fixture", start_here_why: "Test pick." };
  const server = base({ category: cat.id, capabilities: ["voiceover"], install: { remote_url: "https://example.org/mcp" } });
  const capabilityAliases = new Map([["voiceover", "tts"], ["text-to-speech", "tts"], ["speech-to-text", "transcription"]]);
  const ctx = {
    site: { url: "https://example.org" }, categories: [cat], servers: [server], built: "2026-10-26",
    officialCount: 1, remoteCount: 1, capabilityAliases, canonicalCapability: (tag) => capabilityAliases.get(tag) ?? tag,
  };
  const home = renderHome(ctx);
  const guideDir = new URL("../data/guides/", import.meta.url);
  const guides = readdirSync(guideDir).filter((file) => file.endsWith(".json"))
    .flatMap((file) => JSON.parse(readFileSync(new URL(file, guideDir), "utf8")))
    .map((g) => ({ dataset: { guide: g.id }, lang: g.lang, textContent: g.title }));
  for (const g of guides) assert.equal(browser.guideFor(g.textContent, guides), g);
  for (const [q, id, lang = "en"] of [
    ["what is MCP?", "what-is-mcp"], ["how do I make a film with MCP?", "make-a-film"],
    ["How do I make a launch video with agents?", "product-launch-video"],
    ["how to storyboard a movie", "storyboard"], ["AI animation", "animate-a-short"],
    ["how to make a video with Claude Code", "video-with-claude"],
    ["make a video with chat gpt", "video-with-chatgpt"], ["Blender MCP", "blender-mcp"],
    ["怎么用 Blender MCP", "blender-mcp", "zh-Hans"], ["什么是 MCP", "what-is-mcp", "zh-Hans"],
    ["Qué es MCP", "what-is-mcp", "es"], ["como fazer um vídeo com Claude", "video-with-claude", "pt-BR"],
    ["vídeo de lanzamiento", "product-launch-video", "es"],
  ]) {
    const guide = browser.guideFor(q, guides);
    assert.equal(guide?.dataset.guide, id, q);
    assert.equal(guide.lang, lang, q);
  }
  for (const q of ["", "mcp", "tts", "unrelated", "videocamera"]) assert.equal(browser.guideFor(q, guides), undefined, q);
  const category = renderCategory(ctx, cat);
  assert.doesNotMatch(home, /data-cat-section="recent"/, "recent cards should not count twice");
  assert.match(home, /data-filter="audio" aria-pressed="false"/);
  assert.match(category, /id="search"[\s\S]*class="cat-section start-here" data-cat-section="audio"/);
  for (const html of [home, category, renderRemotes(ctx)]) {
    assert.match(html, /id="search-results" role="status"/);
    const aliases = browser.searchAliases(JSON.parse(html.match(/id="search-aliases">([^<]+)/)[1]));
    const hay = " " + browser.normalizeSearch(html.match(/data-search="([^"]+)"/)[1]);
    for (const q of ["tts", "text to speech", "TEXT-TO-SPEECH", "audio fixture", "fixture mcp voiceover", "síntese de voz", "MCP文字转语音"]) {
      assert.ok(browser.searchMatcher(q, aliases)(hay), q);
    }
    for (const q of ["speech to text", "语音转文字", "fixture 未知", "неизвестно", "🎞️"]) {
      assert.ok(!browser.searchMatcher(q, aliases)(hay), q);
    }
  }
  for (const [query, tag] of [
    ["LEGENDAS", "captioning"], ["subtitulos", "captioning"], ["字幕", "captioning"],
    ["dublagem", "dubbing"], ["配音", "dubbing"], ["TRANSCRIÇÃO".normalize("NFD"), "transcription"],
    ["edição de vídeo", "video-editing"], ["视频剪辑", "video-editing"],
    ["geracao de video", "text-to-video"], ["文生视频", "text-to-video"],
  ]) {
    const matches = browser.searchMatcher(query, browser.searchAliases([[tag, tag]]));
    assert.ok(matches(" " + browser.normalizeSearch(tag)), query);
    assert.ok(!matches(" unrelated"), query);
  }
  const step = { servers: [false, false, false, false, true].map((remote) => ({ remote })) };
  assert.deepEqual(browser.playbookPicks(step, true), [{ remote: true }], "filter before truncating");
  assert.equal(browser.playbookPicks({ servers: [{ remote: false }] }, true).length, 0);
  assert.equal(browser.playbookPicks(step, false).length, 4);
}

// Decode the install URIs exactly as each app receives them.
{
  const demo = base({ slug: "filmcraft", install: { stdio_command: "filmcraft-cli mcp --demo" } });
  const remote = base({ install: { remote_url: "https://example.org/mcp" }, auth: { type: "oauth" } });
  for (const s of [demo, remote, base({ install: { stdio_command: "npx -y @org/example@latest" } })]) {
    const links = appLinks(s);
    const expected = JSON.parse(cursorConfig(s)).mcpServers[s.slug];
    const cursor = new URL(links.cursor);
    assert.equal(cursor.protocol + "//" + cursor.host + cursor.pathname, "cursor://anysphere.cursor-deeplink/mcp/install");
    assert.equal(cursor.searchParams.get("name"), s.slug);
    assert.deepEqual(JSON.parse(Buffer.from(cursor.searchParams.get("config"), "base64").toString()), expected);
    const [scheme, payload] = links.vscode.split("?");
    assert.equal(scheme, "vscode:mcp/install");
    assert.deepEqual(JSON.parse(decodeURIComponent(payload)), { name: s.slug, type: expected.url ? "http" : "stdio", ...expected });
  }
  assert.equal(appLinks(demo).codex, "codex mcp add filmcraft -- filmcraft-cli mcp --demo");
  assert.equal(appLinks(remote).codex, "codex mcp add fixture --url https://example.org/mcp");
  for (const s of [
    { ...demo, status: "archived" }, { ...remote, auth: { type: "api_key" } },
    { ...remote, install: { ...remote.install, remote_headers: ["Authorization"] } },
    { ...remote, install: { ...remote.install, generate: false } },
    base({ install: { remote_url: "https://example.org/sse" } }),
    base({ install: { remote_url: "https://example.org/mcp?key=YOUR_KEY" } }),
    ...["npx pkg setup", "node /path/to/app", "npx -y pkg && echo", "uvx pkg --secret SECRET", "npx ../local", "npx -y"].map(stdio_command => base({ install: { stdio_command } })),
  ]) assert.equal(appLinks(s), null, `unsafe or incomplete install link for ${s.install.stdio_command || s.install.remote_url}`);
}

// ------------------------------------------------------------ cmdLike
assert.equal(cmdLike("npx -y mcp-server-hedra"), true);
assert.equal(cmdLike('uvx "sanzaru[all]"'), true, "quoted args are still a command");
assert.equal(cmdLike("claude mcp add --transport http audiopod https://mcp.audiopod.ai --header \"X-API-Key: ap_YOUR_KEY\" --scope user"), true, "--header is a flag, not prose");
assert.equal(cmdLike("Clone the repo, then `docker build -t freesound-mcp .`"), false, "prose");
assert.equal(cmdLike("reaper-mcp-server (after installing from source)"), false, "parenthetical prose");
assert.equal(cmdLike("npx davinci-resolve-mcp setup"), false, "installer subcommand");
assert.equal(cmdLike("npx -y @smithery/cli install @rakeshdavid/tavus-mcp --client claude"), false, "install subcommand");
assert.equal(cmdLike("claude mcp add resolve -- npx davinci-resolve-mcp setup"), false, "installer after --");
assert.equal(cmdLike("npx -y mcp-server-hedra", { generate: false }), false, "install.generate=false opts out");
assert.equal(cmdLike(null), false);
assert.equal(cmdLike(undefined), false);

// Never split installation notes into argv or use a placeholder as the executable.
for (const stdio_command of ["uvx media-mcp — or install from source", "<app-python> -m app_mcp", "npx pkg setup", "   "]) {
  const s = base({ install: { stdio_command } });
  assert.equal(cmdLike(stdio_command), false);
  for (const client of STACK_CLIENTS) {
    assert.equal(stackInstallScript([s], client).servers, 0, `MCP ${client} emitted ${stdio_command}`);
    assert.equal(stackInstallScript([s], client, { configFor: siteConfigFor }).servers, 0, `site ${client} emitted ${stdio_command}`);
  }
}
assert.equal(cmdLike("claude mcp add fixture -- <app-python> -m app_mcp"), false);

// The API key and OAuth answers link only the leading URL in an annotated field.
for (const type of ["api_key", "oauth"]) {
  const s = base({ auth: { type, key_url: "https://example.org/keys — sign in first" } });
  const answer = serverFaq({}, s).find((item) => item.q.endsWith("need an API key?"));
  assert.match(answer.html, /href="https:\/\/example\.org\/keys"/);
  assert.doesNotMatch(answer.text, /sign in first/);
}
{
  const hosted = (remote_url, claude_code = null) => base({ install: { remote_url, claude_code } });
  const sse = hosted("https://example.org/sse/");
  assert.equal(remoteTransport(sse), "SSE");
  assert.equal(remoteTransport(hosted("https://example.org/mcp", "claude mcp add --transport sse fixture https://example.org/mcp")), "SSE");
  assert.equal(remoteTransport(hosted("https://example.org/mcp?ref=/sse")), "Streamable HTTP");
  assert.match(claudeCodeCmd(sse), /--transport sse /);
  assert.match(stackInstallScript([sse], "claude_code").script, /--transport sse /);
  const answer = serverFaq({}, sse)[0];
  assert.match(answer.html, /over SSE/);
  assert.match(answer.text, /over SSE/);
}

assert.equal(installerSubcommand("npx davinci-resolve-mcp setup"), "setup");
assert.equal(installerSubcommand("bithuman mcp"), null, "a non-installer argument is fine");
assert.equal(installerSubcommand("uvx --from git+https://example.com/x.git sonicmatch-mcp"), null, "--from value is the package");
assert.equal(installerSubcommand("npx -y -p @clipwright/mcp-server clipwright-mcp"), null, "-p value is the package");
assert.equal(installerSubcommand("pipx run some-mcp init"), "init");
assert.equal(installerSubcommand("npx -y mcp-remote@latest https://mcp.canva.com/mcp"), null);

// ------------------------------------------------------ claudeCodeCmd
{
  const s = base({ install: { claude_code: null, remote_url: "https://mcp.example.com/mcp", stdio_command: null }, auth: { type: "oauth", env_var: null, key_url: "https://example.com" } });
  assert.equal(claudeCodeCmd(s), "claude mcp add --transport http fixture https://mcp.example.com/mcp", "remote + OAuth derives the http add");
  assert.equal(desktopConfig(s), JSON.stringify({ mcpServers: { fixture: { command: "npx", args: ["-y", "mcp-remote", "https://mcp.example.com/mcp"] } } }, null, 2));
  assert.equal(cursorConfig(s), JSON.stringify({ mcpServers: { fixture: { url: "https://mcp.example.com/mcp" } } }, null, 2));
}
{
  const s = base({ install: { claude_code: null, remote_url: "https://mcp.example.com/mcp", remote_headers: ["Authorization"], stdio_command: null }, auth: { type: "api_key", env_var: null, key_url: null } });
  assert.equal(claudeCodeCmd(s), null, "a remote that needs headers gets no header-less command invented for it");
  assert.equal(desktopConfig(s), null);
  assert.equal(cursorConfig(s), null);
}
{
  const s = base({ install: { claude_code: "claude mcp add --transport http fixture https://mcp.example.com/mcp --header \"X-API-Key: YOUR_KEY\"", remote_url: "https://mcp.example.com/mcp", remote_headers: ["X-API-Key"], stdio_command: null } });
  assert.equal(claudeCodeCmd(s), s.install.claude_code, "an explicit verified command with --header is used as written");
}
{
  const s = base({ install: { claude_code: null, remote_url: null, stdio_command: "npx -y mcp-server-hedra" }, auth: { type: "api_key", env_var: "HEDRA_API_KEY", key_url: null } });
  assert.equal(claudeCodeCmd(s), "claude mcp add fixture -- npx -y mcp-server-hedra");
  assert.deepEqual(JSON.parse(desktopConfig(s)), { mcpServers: { fixture: { command: "npx", args: ["-y", "mcp-server-hedra"], env: { HEDRA_API_KEY: "YOUR_KEY_HERE" } } } });
  assert.deepEqual(JSON.parse(cursorConfig(s)), JSON.parse(desktopConfig(s)));
}
{
  const s = base({ install: { claude_code: null, remote_url: null, stdio_command: 'uvx "sanzaru[all]"' } });
  assert.equal(claudeCodeCmd(s), 'claude mcp add fixture -- uvx "sanzaru[all]"', "quoted args pass through to the shell command");
  assert.equal(desktopConfig(s), null, "quoted args are not split into JSON argv");
  assert.equal(cursorConfig(s), null);
}
{
  const s = base({ install: { claude_code: null, remote_url: null, stdio_command: "npx davinci-resolve-mcp setup" } });
  assert.equal(claudeCodeCmd(s), null, "an installer wizard is never registered as the server");
  assert.equal(desktopConfig(s), null);
  assert.equal(cursorConfig(s), null);
}
{
  const s = base({ install: { claude_code: null, remote_url: null, stdio_command: "Clone the repo, then run it with uv" } });
  assert.equal(claudeCodeCmd(s), null, "prose is not a command");
  assert.equal(desktopConfig(s), null);
}
{
  const s = base({ install: { claude_code: "claude mcp add --transport http fixture https://mcp.example.com/mcp", remote_url: "https://mcp.example.com/mcp", stdio_command: "npx -y fixture-mcp", generate: false } });
  assert.equal(claudeCodeCmd(s), s.install.claude_code, "generate:false keeps the explicit verified command");
  assert.equal(desktopConfig(s), null, "generate:false stops derived JSON");
  assert.equal(cursorConfig(s), null);
}

// -------------------------------------------------- serverDescription
{
  const s = base({ install: { remote_url: "https://mcp.example.com/mcp" }, auth: { type: "oauth" } });
  assert.equal(serverDescription(s), "Generates fixtures. · Official · hosted remote · OAuth · verified Oct 26, 2026");
}
{
  const s = base({ official: false, auth: { type: "api_key", env_var: "X" } });
  assert.equal(serverDescription(s), "Generates fixtures. · Community · local · API key · verified Oct 26, 2026");
}
{
  const long = "A".repeat(60) + " " + "B".repeat(60) + " tail of the tagline that runs long.";
  const s = base({ tagline: long, auth: { type: "local-app" } });
  const d = serverDescription(s);
  assert.ok(d.length <= 155, `description is ${d.length} chars`);
  assert.ok(long.startsWith(d) || d.startsWith(long), "trailing facts drop before the tagline is cut");
  assert.ok(!/[^\p{L}\p{N}.)]$/u.test(d), "ends cleanly");
}
{
  const tagline = "x".repeat(200);
  const d = serverDescription(base({ tagline }));
  assert.ok(d.length <= 155 && tagline.startsWith(d), "an overlong tagline trims at the budget");
}
{
  const d = serverDescription(base({ tagline: "" }));
  assert.ok(d.startsWith("First sentence of the description."), "an empty tagline falls back to the first sentence");
}

// ----------------------------------------------------------- caveats
assert.deepEqual(
  sentences("Hosted server bills credits. Re-checked 26 Oct 2026: endpoint answers 401. See github.com/x/y for v4.10.4 notes. Expect no fixes."),
  ["Hosted server bills credits.", "Re-checked 26 Oct 2026: endpoint answers 401.", "See github.com/x/y for v4.10.4 notes.", "Expect no fixes."],
);
assert.deepEqual(
  caveatsFor(base({ notes: "Hosted server bills credits. Re-checked 26 Oct 2026: endpoint answers 401. Asset URLs expire after 24h. Expect no fixes." })),
  ["Hosted server bills credits.", "Asset URLs expire after 24h."],
  "verification-log sentences are skipped and two caveats remain",
);
assert.deepEqual(caveatsFor(base({ caveats: ["Quota is 10 renders a day.", " "], notes: "Ignored when caveats exist." })), ["Quota is 10 renders a day."]);
assert.deepEqual(caveatsFor(base({ notes: null })), []);

// ------------------------------------------------ whole-stack install scripts
// A playbook's stack is one paste. Inactive listings and listings that opt out of generated
// installs are skipped with a comment, never guessed at; the key checklist follows the route.
{
  const remote = base({ slug: "hosted", name: "Hosted", install: { claude_code: null, remote_url: "https://mcp.example.com/mcp", stdio_command: null }, auth: { type: "oauth", env_var: "HOSTED_KEY", key_url: "https://example.com/keys" } });
  const local = base({ slug: "local", name: "Local", install: { claude_code: null, remote_url: null, stdio_command: "npx -y local-mcp" }, auth: { type: "api_key", env_var: "LOCAL_KEY", key_url: "https://local.example.com/keys — make one" } });
  const headers = base({ slug: "headers", name: "Headers", install: { claude_code: "claude mcp add --transport http headers https://h.example.com/mcp --header \"Authorization: Bearer YOUR_KEY\"", remote_url: "https://h.example.com/mcp", remote_headers: ["Authorization"], stdio_command: null }, auth: { type: "api_key", env_var: "H_KEY", key_url: null } });
  const dead = base({ slug: "gone", name: "Gone", status: "dead", install: { claude_code: null, remote_url: null, stdio_command: "npx -y gone-mcp" } });
  const optOut = base({ slug: "optout", name: "Opt Out", install: { claude_code: null, remote_url: "https://o.example.com/mcp", stdio_command: "npx -y optout-mcp", generate: false } });
  const prose = base({ slug: "prose", name: "Prose", install: { claude_code: null, remote_url: null, stdio_command: "Clone the repo, then run setup.sh" }, auth: { type: "local-app", env_var: null, key_url: "Needs the app open" } });
  const stack = [remote, local, headers, dead, optOut, prose];
  const opts = { title: "Fixture Stack", url: "https://mcp.film/playbooks/fixture/", configFor: siteConfigFor };

  const cc = stackInstallScript(stack, "claude_code", opts);
  assert.equal(cc.servers, 3);
  const commands = cc.script.split("\n").filter((l) => l && !l.startsWith("#"));
  assert.deepEqual(commands, [
    "claude mcp add --transport http hosted https://mcp.example.com/mcp",
    "claude mcp add local -- npx -y local-mcp",
    headers.install.claude_code,
  ], "one line per installable server, in stack order, from the per-listing generators");
  assert.match(cc.script, /^# skipped gone: listing is dead/m, "inactive listings are skipped with a comment");
  assert.match(cc.script, /^# skipped optout: listing opts out of generated installs/m, "install.generate:false is skipped with a comment");
  assert.match(cc.script, /^# skipped prose: no copy-paste install/m, "prose installs are skipped, not run");
  assert.ok(!/gone-mcp|optout-mcp|setup\.sh/.test(commands.join("\n")), "no command for a skipped listing");
  assert.match(cc.script, /^# Local — needs LOCAL_KEY \(https:\/\/local\.example\.com\/keys\)$/m, "env var and the leading key URL ride above the line");
  assert.match(cc.script, /^# Hosted — OAuth: sign in when the client first connects$/m);
  assert.deepEqual(cc.skipped.map((x) => x.slug), ["gone", "optout", "prose"]);
  assert.deepEqual(cc.checklist.map((x) => [x.slug, x.env_var ?? null]), [["hosted", null], ["local", "LOCAL_KEY"], ["headers", "H_KEY"]],
    "a hosted OAuth route needs no env var; a key route names it");

  const desktop = stackInstallScript(stack, "claude_desktop", opts);
  assert.deepEqual(Object.keys(desktop.config.mcpServers), ["hosted", "local"], "merged config; a header-only remote cannot be expressed");
  assert.deepEqual(desktop.config.mcpServers.local, { command: "npx", args: ["-y", "local-mcp"], env: { LOCAL_KEY: "YOUR_KEY_HERE" } });
  assert.deepEqual(desktop.config.mcpServers.hosted.args, ["-y", "mcp-remote", "https://mcp.example.com/mcp"]);
  assert.match(desktop.skipped.find((x) => x.slug === "headers").reason, /custom headers \(Authorization\)/);
  assert.equal(desktop.file, "claude_desktop_config.json");
  const cursor = stackInstallScript(stack, "cursor", opts);
  assert.deepEqual(cursor.config.mcpServers.hosted, { url: "https://mcp.example.com/mcp" });
  assert.equal(cursor.file, ".cursor/mcp.json");
  assert.deepEqual(STACK_CLIENTS, ["claude_code", "claude_desktop", "cursor"]);

  // The meta-MCP assembles with its own installConfig; on these fixtures it must agree with the site.
  for (const client of STACK_CLIENTS) {
    assert.deepEqual(stackInstallScript(stack, client, { ...opts, configFor: undefined }), stackInstallScript(stack, client, opts), `core and site agree for ${client}`);
  }
}

// ------------------------------------------------------------ status
const ctx = { built: "2026-10-26T12:00:00.000Z" };
assert.equal(isInactive(base()), false);
assert.equal(isInactive(base({ status: "dead" })), true);
assert.equal(isInactive(base({ status: "nonsense" })), false, "unknown statuses are ignored, not rendered");
assert.equal(statusLabel(base({ status: "archived" })), "Archived");
assert.equal(verificationStatus(ctx, base()).tone, "fresh");
assert.equal(verificationStatus(ctx, base({ status: "dead" })).tone, "inactive", "dead listings are never freshly checked");
assert.equal(verificationStatus(ctx, base({ status: "deprecated" })).label, "Deprecated");

console.log("✓ template fixtures passed");
