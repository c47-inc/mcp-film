#!/usr/bin/env node
// Meta-MCP server checks: protocol negotiation, response shapes, search quality,
// status filtering, install validation and the Martini runbook. Run after `node build.mjs`.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { spawn } from "node:child_process";
import { makeCallTool, TOOLS, PROTOCOL_VERSIONS, negotiateProtocolVersion, initializeResult, SERVER_INSTRUCTIONS } from "../packages/mcp-server/core.mjs";
import { mcpHandleMessage } from "../dist/_worker.js";

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const json = (file) => JSON.parse(read(file));
const registry = json("dist/api/registry.json");
const loaders = {
  loadRegistry: async () => registry,
  loadRecommendations: async () => json("dist/api/recommendations.json"),
  loadPlaybooks: async () => json("dist/api/playbooks.json"),
  loadPulse: async () => json("dist/api/pulse.json"),
  loadGuides: async () => json("dist/api/guides.json"),
};
const call = makeCallTool(loaders, "test");

// ---- 1. Protocol negotiation: a supported version is echoed, anything else gets the latest.
assert.deepEqual(PROTOCOL_VERSIONS, ["2025-11-25", "2025-06-18", "2025-03-26"]);
for (const v of PROTOCOL_VERSIONS) assert.equal(negotiateProtocolVersion(v), v);
for (const v of ["2024-11-05", "9999-01-01", "", undefined, null, 42]) assert.equal(negotiateProtocolVersion(v), "2025-11-25", String(v));
const init = initializeResult("2025-06-18", "1.2.3");
assert.equal(init.protocolVersion, "2025-06-18");
assert.equal(init.serverInfo.version, "1.2.3");
assert.equal(init.instructions, SERVER_INSTRUCTIONS);
assert.doesNotMatch(SERVER_INSTRUCTIONS, /martini/i);
assert.ok(SERVER_INSTRUCTIONS.length < 600, `instructions ${SERVER_INSTRUCTIONS.length} chars`);
for (const s of ["recommend_film_mcps", "search_film_mcps", "get_install_config", "list_client_profiles"]) {
  assert.ok(SERVER_INSTRUCTIONS.includes(s), s);
}

// Edge worker: same result through the JSON-RPC handler.
const edgeInit = await mcpHandleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } }, call);
assert.equal(edgeInit.result.protocolVersion, "2025-11-25");
assert.equal(edgeInit.result.instructions, SERVER_INSTRUCTIONS);
assert.equal((await mcpHandleMessage({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2025-03-26" } }, call)).result.protocolVersion, "2025-03-26");

// Stdio server: spawn it (offline unless told otherwise) and drive a few messages.
// `messages` may contain a number: a pause in milliseconds before the next message.
async function stdio(messages, env = { MCP_FILM_OFFLINE: "1" }) {
  const child = spawn(process.execPath, [new URL("../packages/mcp-server/server.mjs", import.meta.url).pathname], {
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "inherit"],
  });
  let out = "";
  const wanted = messages.filter((m) => typeof m === "object" && m.id !== undefined).length;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("stdio server timed out")), 15000);
    child.stdout.on("data", (d) => {
      out += d;
      if (out.split("\n").filter(Boolean).length >= wanted) { clearTimeout(timer); resolve(); }
    });
    (async () => {
      for (const m of messages) {
        if (typeof m === "number") await new Promise((r) => setTimeout(r, m));
        else child.stdin.write(JSON.stringify(m) + "\n");
      }
    })();
  });
  child.kill();
  return out.split("\n").filter(Boolean).map((l) => JSON.parse(l));
}
const [stdioInit, stdioList] = await stdio([
  { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2030-01-01" } },
  { jsonrpc: "2.0", method: "notifications/initialized" },
  { jsonrpc: "2.0", id: 2, method: "tools/list" },
]);
assert.equal(stdioInit.result.protocolVersion, "2025-11-25");
assert.equal(stdioInit.result.instructions, SERVER_INSTRUCTIONS);
assert.deepEqual(stdioList.result.tools.map((t) => t.name), TOOLS.map((t) => t.name));
console.log(`M1: ${JSON.stringify({ negotiated: stdioInit.result.protocolVersion, instructions_chars: SERVER_INSTRUCTIONS.length })}`);

// A guide can be read without fetching the registry. Missing translations stay explicit.
{
  const doc = await loaders.loadGuides();
  assert.deepEqual(json("packages/mcp-server/guides.snapshot.json"), doc);
  assert.ok(json("packages/mcp-server/package.json").files.includes("guides.snapshot.json"));
  assert.ok(stdioList.result.tools.some((t) => t.name === "get_film_guide"));
  const guideOnly = makeCallTool({ loadGuides: async () => doc }, "test");
  const browse = await guideOnly("get_film_guide");
  assert.equal(browse.lang, "en");
  assert.ok(browse.count > 0);
  assert.deepEqual(browse.languages, [...new Set(doc.guides.map((g) => g.lang))]);
  for (const lang of browse.languages) {
    const list = await guideOnly("get_film_guide", { lang: lang.toLowerCase() });
    const expected = doc.guides.filter((g) => g.lang === lang);
    assert.equal(list.count, expected.length);
    assert.deepEqual(list.guides.map((g) => g.id), expected.map((g) => g.id));
    for (const g of list.guides) {
      assert.equal(g.lang, lang);
      assert.deepEqual(g.languages, doc.guides.filter((row) => row.id === g.id).map((row) => row.lang));
      assert.ok(g.title && g.url && g.markdown && !("steps" in g) && !("prompt" in g));
      const full = await guideOnly("get_film_guide", { id: g.id, lang });
      const source = expected.find((row) => row.id === g.id);
      assert.equal(full.answer, source.answer);
      assert.equal(full.prompt, source.prompt);
      assert.equal(full.caption, source.caption);
      assert.deepEqual(full.flow, source.flow);
      assert.deepEqual(full.exercise, source.exercise);
      assert.deepEqual(full.steps, source.steps);
      for (const url of [full.url, full.markdown, ...full.links.map((l) => l.url), ...full.sources.map((l) => l.url)]) {
        assert.equal(new URL(url).protocol, "https:");
      }
    }
  }
  const badId = await guideOnly("get_film_guide", { id: "missing-guide" });
  assert.ok(badId.error && badId.valid_ids.includes(browse.guides[0].id));
  const badLang = await guideOnly("get_film_guide", { lang: "xx" });
  assert.ok(badLang.error && badLang.valid_languages.includes("en"));
  const partial = makeCallTool({ loadGuides: async () => ({ guides: [
    { ...doc.guides[0], id: "first", lang: "en" }, { ...doc.guides[0], id: "second", lang: "es" },
  ] }) }, "test");
  const malformed = makeCallTool({ loadGuides: async () => ({ guides: [{}] }) }, "test");
  assert.ok((await malformed("get_film_guide")).error);
  const unavailable = await partial("get_film_guide", { id: "first", lang: "es" });
  assert.ok(unavailable.error && !unavailable.answer);
  assert.deepEqual(unavailable.valid_languages, ["en"]);
  assert.deepEqual(unavailable.valid_ids, ["second"]);
  const { id, lang } = doc.guides.find((g) => g.lang !== "en");
  const params = { name: "get_film_guide", arguments: { id, lang } };
  const [offline] = await stdio([{ jsonrpc: "2.0", id: 1, method: "tools/call", params }]);
  assert.deepEqual(offline.result.structuredContent, await call(params.name, params.arguments));
}

// ---- 2. Token diet: compact JSON text + structuredContent, paged lists, lean picks.
const size = (x) => JSON.stringify(x).length;
const sizes = {};
for (const [tool, args] of [
  ["search_film_mcps", {}],
  ["list_film_capabilities", {}],
  ["recommend_film_mcps", { brief: "avatar UGC ad with voiceover" }],
  ["get_film_capability", { capability: "text-to-video" }],
  ["list_film_recommendations", {}],
  ["plan_film_stack", {}],
]) sizes[`${tool}${Object.keys(args).length ? ":" + Object.values(args)[0] : ""}`] = size(await call(tool, args));
assert.ok(sizes.list_film_recommendations < 25000, `list_film_recommendations is ${sizes.list_film_recommendations} chars`);
const browseList = await call("list_film_recommendations", {});
assert.ok(browseList.recommendations.every((r) => !("fallback_servers" in r) && r.primary_servers.every((p) => !("why" in p) && "role" in p)), "the browse list stays lean");
assert.ok(sizes.search_film_mcps < 20000, `no-arg search_film_mcps is ${sizes.search_film_mcps} chars`);
assert.ok(sizes.list_film_capabilities < 12000, `list_film_capabilities is ${sizes.list_film_capabilities} chars`);
const fullSize = size(await call("recommend_film_mcps", { brief: "avatar UGC ad with voiceover", verbosity: "full" }));
sizes["recommend_film_mcps:full"] = fullSize;
assert.ok(sizes["recommend_film_mcps:avatar UGC ad with voiceover"] < 0.8 * fullSize, `compact recommend_film_mcps (${sizes["recommend_film_mcps:avatar UGC ad with voiceover"]}) should be well under verbosity=full (${fullSize})`);

const activeServers = registry.servers.filter((s) => !["dead", "archived", "deprecated"].includes(s.status));
const firstPage = await call("search_film_mcps", {});
assert.equal(firstPage.count, 20);
assert.equal(firstPage.total, activeServers.length);
assert.equal((await call("search_film_mcps", { include_inactive: true })).total, registry.servers.length);
// Evidence (data/health.json, derived at build): compact results carry it, get_film_mcp carries
// the probe facts, answering_only keeps hosted endpoints that answered the daily check.
assert.ok(firstPage.servers.every((s) => ["endpoint_answered", "package_resolves", "docs_checked"].includes(s.evidence)));
const answering = await call("search_film_mcps", { answering_only: true, limit: 100 });
assert.equal(answering.total, registry.servers.filter((s) => s.evidence === "endpoint_answered" && !s.status).length);
assert.ok(answering.servers.every((s) => s.evidence === "endpoint_answered" && s.remote));
const probed = registry.servers.find((s) => s.last_probe);
if (probed) {
  const full = await call("get_film_mcp", { slug: probed.slug });
  assert.deepEqual(full.last_probe, probed.last_probe);
  assert.ok(["ok", "auth_required", "handshake_only", "error", "unreachable"].includes(full.last_probe.result));
}
assert.equal(firstPage.offset, 0);
assert.equal(firstPage.next_offset, 20);
assert.equal(Object.hasOwn(firstPage.servers[0], "markdown_url"), false);
assert.ok(firstPage.servers[0].url.startsWith("https://mcp.film/mcps/"));
const secondPage = await call("search_film_mcps", { offset: firstPage.next_offset, limit: 5 });
assert.equal(secondPage.count, 5);
assert.equal(secondPage.servers[0].slug, (await call("search_film_mcps", { limit: 25 })).servers[20].slug);
const lastPage = await call("search_film_mcps", { offset: activeServers.length - 3, limit: 100 });
assert.equal(lastPage.count, 3);
assert.equal(lastPage.next_offset, null);
assert.equal((await call("search_film_mcps", { limit: 0 })).count, 20, "non-positive limit falls back to the default");
assert.equal((await call("search_film_mcps", { limit: 9999 })).count, 100);

const caps = await call("list_film_capabilities", {});
assert.equal(caps.min_count, 2);
assert.ok(caps.capabilities.every((c) => c.count >= 2 && c.url && !("markdown" in c) && !("json" in c)));
assert.ok(caps.total > caps.count || caps.next_offset === null);
// Alias tags fold onto their canonical capability, as on the site; the index names the aliases it absorbed.
const capTags = (await call("list_film_capabilities", { min_count: 1, limit: 100, offset: 0 })).capabilities;
const allCaps = [];
for (let offset = 0, page; (page = await call("list_film_capabilities", { min_count: 1, limit: 100, offset })).count; offset = page.next_offset ?? Infinity) { allCaps.push(...page.capabilities); if (page.next_offset === null) break; }
const capNames = new Set(allCaps.map((c) => c.capability));
assert.ok(capTags.length && capNames.has("lip-sync") && capNames.has("tts") && capNames.has("captioning"));
// Tags the registry actually uses as aliases are absorbed by their canonical entry and listed there.
for (const [alias, canonical] of [["text-to-speech", "tts"], ["captions", "captioning"], ["subtitles", "captioning"], ["sound-effects", "sfx"], ["speech-to-text", "transcription"], ["stt", "transcription"], ["talking-head", "avatar-video"]]) {
  if (!registry.servers.some((s) => (s.capabilities ?? []).includes(alias))) continue;
  assert.ok(!capNames.has(alias), `${alias} folds into ${canonical}`);
  assert.ok((allCaps.find((c) => c.capability === canonical)?.aliases ?? []).includes(alias), `${canonical} lists ${alias}`);
}
assert.equal((await call("search_film_mcps", { capability: "text-to-speech", limit: 100 })).total, (await call("search_film_mcps", { capability: "tts", limit: 100 })).total);
const capOne = await call("list_film_capabilities", { min_count: 1, limit: 1 });
assert.equal(capOne.count, 1);
assert.equal(capOne.next_offset, 1);
assert.ok(capOne.total > caps.total);
const t2v = await call("get_film_capability", { capability: "text-to-video", limit: 3 });
assert.equal(t2v.servers.length, 3);
assert.ok(t2v.total >= 3 && t2v.next_offset === 3);

// Every list response says how much it holds and whether it was cut.
for (const [tool, args, key] of [
  ["search_film_mcps", {}, "servers"],
  ["list_film_capabilities", {}, "capabilities"],
  ["get_film_capability", { capability: "text-to-video" }, "servers"],
  ["list_film_playbooks", {}, "playbooks"],
  ["list_film_recommendations", {}, "recommendations"],
]) {
  const r = await call(tool, args);
  for (const k of ["count", "total", "limit", "offset", "next_offset", "truncated"]) assert.ok(k in r, `${tool}.${k}`);
  assert.equal(r.count, r[key].length, tool);
  assert.equal(r.truncated, r.next_offset !== null, tool);
  assert.equal(r.truncated, r.total > r.offset + r.count, tool);
}
// verbosity=full restores the complete pick objects; the default is compact, under one key and its alias.
const fullRec = await call("recommend_film_mcps", { brief: "avatar UGC ad with voiceover", verbosity: "full" });
assert.ok(fullRec.recommendations[0].primary[0].server.url.startsWith("https://mcp.film/mcps/"));
assert.ok(fullRec.recommendations[0].fallback_servers.every((f) => "tagline" in f));
assert.ok(size(fullRec) > sizes["recommend_film_mcps:avatar UGC ad with voiceover"]);
const compactRec = await call("recommend_film_mcps", { brief: "avatar UGC ad with voiceover" });
assert.deepEqual(compactRec.recommendations[0].primary, compactRec.recommendations[0].primary_servers);
assert.ok(compactRec.recommendations[0].fallback_servers.every((f) => !("tagline" in f) && "slug" in f && "remote" in f));

const rpc = await mcpHandleMessage({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "search_film_mcps", arguments: { limit: 2 } } }, call);
assert.equal(rpc.result.content[0].text, JSON.stringify(rpc.result.structuredContent));
assert.ok(!rpc.result.content[0].text.includes("\n  "), "compact JSON, not pretty-printed");
assert.equal(rpc.result.structuredContent.count, 2);
assert.equal(rpc.result.isError, false);
const rpcErr = await mcpHandleMessage({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_film_mcp", arguments: { slug: "nope" } } }, call);
assert.equal(rpcErr.result.isError, true);
assert.ok(rpcErr.result.structuredContent.error);
const [stdioCall] = await stdio([{ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_client_profiles", arguments: {} } }]);
assert.deepEqual(JSON.parse(stdioCall.result.content[0].text), stdioCall.result.structuredContent);
assert.ok(stdioCall.result.structuredContent.clients.length >= 4);
console.log(`M2: ${JSON.stringify(sizes)}`);

// ---- 3. Search quality: word-boundary tokens, aliases, did_you_mean.
const slugs = async (args) => (await call("search_film_mcps", { limit: 100, ...args })).servers.map((s) => s.slug);
const lipSync = await slugs({ query: "lip sync" });
assert.ok(lipSync.length > 0);
assert.ok(lipSync.includes("sync-labs"));
assert.ok(!lipSync.includes("autoposting"), "'lip sync' must not match clip + async in a social scheduler");
assert.ok(lipSync.every((slug) => {
  const s = registry.servers.find((x) => x.slug === slug);
  return /\blip[\s-]?sync/i.test(`${s.tagline} ${s.description} ${(s.capabilities ?? []).join(" ")} ${(s.tools_sample ?? []).join(" ")}`);
}), "every lip sync hit says lip sync somewhere");
assert.deepEqual(await slugs({ query: "lipsync" }), lipSync);
assert.deepEqual(await slugs({ query: "lip-sync" }), lipSync);
assert.deepEqual(await slugs({ query: "LIP SYNC" }), lipSync);
assert.deepEqual(await slugs({ query: "text to speech" }), await slugs({ query: "tts" }));
assert.deepEqual(await slugs({ query: "subtitles" }), await slugs({ query: "captions" }));
for (const [canonical, queries] of [
  ["captioning", ["legendas", "subtítulos", "字幕"]],
  ["dubbing", ["dublagem", "配音"]],
  ["video-editing", ["EDIÇÃO DE VÍDEO", "edicao de video", "视频剪辑"]],
  ["text-to-video", ["geração de vídeo", "MCP视频生成"]],
  ["transcription", ["transcrição", "语音转文字"]],
  ["tts", ["síntese de voz", "文字转语音"]],
]) {
  const expected = await slugs({ query: canonical });
  assert.ok(expected.length, canonical);
  for (const query of queries) assert.deepEqual(await slugs({ query }), expected, query);
}
for (const query of ["未知的电影工具", "неизвестно", "blender 未知的电影工具", "🎬"]) {
  assert.deepEqual(await slugs({ query }), [], `${query} must not fall back to an unfiltered search`);
}
assert.deepEqual(await slugs({ query: "4k" }), await slugs({ query: "upscale" }));
assert.ok((await slugs({ query: "upscale video" })).includes("topaz") || (await slugs({ query: "upscale" })).length > 0);
// All tokens must match, in any field and any order; an alias phrase is the stricter form of its loose word order.
const phrase = await slugs({ query: "voice cloning" });
const loose = await slugs({ query: "cloning voice" });
assert.ok(phrase.length > 0 && phrase.every((s) => loose.includes(s)));
assert.deepEqual(await slugs({ query: "video upscale" }), await slugs({ query: "upscale video" }));
assert.ok((await slugs({ query: "oauth elevenlabs" })).includes("elevenlabs"), "auth type and name are searchable");
assert.ok((await slugs({ query: "freemium elevenlabs" })).includes("elevenlabs"), "pricing is searchable");
assert.ok((await slugs({ query: "voice-speech" })).length > 0, "category id is searchable");
// Creative-app names and aliases (data/apps.json via registry.apps) find the servers that drive the app.
assert.ok(Array.isArray(registry.apps) && registry.apps.length > 0, "registry.json carries apps");
assert.ok((await slugs({ query: "c4d" })).includes("cinema4d"), "'c4d' finds Maxon's Cinema 4D server");
assert.deepEqual(await slugs({ query: "cinema4d" }), await slugs({ query: "c4d" }));
const resolveHits = await slugs({ query: "resolve" });
for (const slug of ["davinci-resolve-studio", "davinci-resolve", "davinci-resolve-ai-bridge"]) assert.ok(resolveHits.includes(slug), `'resolve' finds ${slug}`);
assert.ok((await slugs({ query: "fcp" })).includes("fcpxml-mcp"), "'fcp' finds the FCPXML server");
assert.ok((await slugs({ query: "ae" })).includes("after-effects"), "'ae' finds After Effects");
assert.ok((await slugs({ query: "ue5" })).includes("unreal-mcp-epic"), "'ue5' finds Epic's Unreal server");
assert.ok(!(await slugs({ query: "c4d" })).includes("blender"), "an alias does not leak to other apps' servers");
const tokensOut = await call("search_film_mcps", { query: "the lip sync for a video" });
assert.deepEqual(tokensOut.query_tokens, ["lipsync", "video"]);
// Zero results: did_you_mean and a hint; unknown category and capability are errors with valid values.
const typo = await call("search_film_mcps", { query: "lipsinc" });
assert.equal(typo.total, 0);
assert.deepEqual(typo.did_you_mean.capabilities, ["lip-sync"]);
assert.ok(typo.hint);
const badCat = await call("search_film_mcps", { category: "video_generation" });
assert.match(badCat.error, /Unknown category/);
assert.deepEqual(badCat.valid_categories, registry.categories.map((c) => c.id));
assert.equal(badCat.did_you_mean.categories[0], "video-generation");
const badCap = await call("search_film_mcps", { capability: "lipsinc" });
assert.match(badCap.error, /No capability tag/);
assert.deepEqual(badCap.did_you_mean.capabilities, ["lip-sync"]);
const viaAlias = await call("search_film_mcps", { capability: "lipsync", limit: 100 });
assert.deepEqual(viaAlias.capability, { requested: "lipsync", resolved: "lip-sync" });
assert.deepEqual(viaAlias.servers.map((s) => s.slug), (await call("search_film_mcps", { capability: "lip-sync", limit: 100 })).servers.map((s) => s.slug));
assert.equal((await call("search_film_mcps", { query: "xyzzy plugh" })).did_you_mean, undefined);
// get_film_capability resolves aliases and names the resolution.
const capAlias = await call("get_film_capability", { capability: "lipsync" });
assert.equal(capAlias.capability, "lip-sync");
assert.equal(capAlias.resolved_from, "lipsync");
assert.equal((await call("get_film_capability", { capability: "text to speech" })).capability, "tts");
assert.equal((await call("get_film_capability", { capability: "lip-sync" })).resolved_from, undefined);
assert.deepEqual((await call("get_film_capability", { capability: "lipsinc" })).did_you_mean.capabilities, ["lip-sync"]);
assert.deepEqual((await call("list_film_capabilities", { query: "lip sync" })).capabilities.map((c) => c.capability), ["lip-sync"]);
// A runtime alias map on the registry document extends the built-ins.
const aliased = makeCallTool({ ...loaders, loadRegistry: async () => ({ ...registry, capability_aliases: { "lip-sync": ["mouth matching"] } }) }, "test");
assert.deepEqual((await aliased("search_film_mcps", { query: "mouth matching", limit: 100 })).servers.map((s) => s.slug), lipSync);
console.log(`M3: ${JSON.stringify({ lip_sync: lipSync.length, typo: typo.did_you_mean, bad_category: badCat.did_you_mean.categories })}`);

// ---- 4. Dead/archived/deprecated listings (synthetic: the live data may not carry status yet).
const martini = registry.servers.find((s) => s.slug === "martini");
const synth = (slug, status, extra = {}) => ({ ...martini, slug, name: `Zzsynth ${slug}`, official: true, featured: false, ...(status ? { status } : {}), ...extra });
const withStatus = {
  ...registry,
  servers: [
    synth("synth-live", undefined),
    synth("synth-dead", "dead"),
    synth("synth-archived", "archived", { category: "video-generation" }),
    synth("synth-deprecated", "deprecated"),
    ...registry.servers,
  ],
};
const recs = json("dist/api/recommendations.json");
const retire = (slug) => ({ ...martini, slug, status: "dead" });
const statusCall = makeCallTool({
  ...loaders,
  loadRegistry: async () => withStatus,
  // Retire a real primary pick in one route and the whole primary list in another.
  loadRecommendations: async () => recs,
}, "test");
const active = await statusCall("search_film_mcps", { query: "zzsynth", limit: 100 });
assert.deepEqual(active.servers.map((s) => s.slug), ["synth-live"]);
assert.equal(active.servers[0].status, undefined);
const all = await statusCall("search_film_mcps", { query: "zzsynth", include_inactive: true, limit: 100 });
assert.deepEqual(all.servers.map((s) => [s.slug, s.status]), [["synth-live", undefined], ["synth-dead", "dead"], ["synth-archived", "archived"], ["synth-deprecated", "deprecated"]]);
assert.equal((await statusCall("get_film_mcp", { slug: "synth-dead" })).status, "dead", "get_film_mcp stays full and keeps status");
// plan_film_stack: a retired studio never becomes a pick, even when it would out-score the field.
const plan = await statusCall("plan_film_stack", {});
const shootPicks = plan.plan.find((p) => p.stage === "shoot").picks.map((p) => p.slug);
assert.ok(shootPicks.includes("synth-live"));
assert.ok(!shootPicks.some((s) => ["synth-dead", "synth-archived", "synth-deprecated"].includes(s)));
const planAll = await statusCall("plan_film_stack", { include_inactive: true });
assert.ok(planAll.plan.find((p) => p.stage === "shoot").picks.some((p) => p.status === "dead" || p.status === "deprecated"));
// An archived listing can explain its status, but never offers a fresh install.
for (const status of ["dead", "archived", "deprecated"]) {
  for (const client of ["claude_code", "claude_desktop", "cursor", "hosted_remote", "generic_remote"]) {
    const cfg = await statusCall("get_install_config", { slug: "synth-" + status, client });
    assert.ok(cfg.error && cfg.status === status && cfg.page.endsWith("/synth-" + status + "/"));
    assert.ok(!cfg.config && !cfg.command && !cfg.remote_url && !cfg.setup_check);
  }
}
{
  const local = synth("edit-local", null, { category: "editing-post", install: { stdio_command: "uvx fixture" }, auth: { type: "none" }, pricing: "free" });
  const remote = synth("edit-remote", null, { category: local.category, install: { remote_url: "https://example.org/mcp" }, auth: { type: "oauth" }, pricing: "paid" });
  const bridge = { ...local, slug: "edit-bridge", install: { ...local.install, ...remote.install } };
  const api = { ...local, slug: "edit-api", auth: { type: "api_key" }, pricing: "paid" };
  const recipe = { id: "eligible", title: "Trailer", primary_servers: [local] };
  const planner = makeCallTool({
    loadRegistry: async () => ({ servers: [remote, bridge, local, api], categories: registry.categories, _source: "bundled snapshot" }),
    loadPlaybooks: async () => ({ playbooks: [
      { ...recipe, id: "mixed-steps", steps: [{ servers: [remote] }] },
      { ...recipe, id: "mixed-fallback", fallback_servers: [remote] },
      recipe,
    ] }),
  }, "test");
  const cut = (result) => result.plan.find((stage) => stage.stage === "cut").picks.map((s) => s.slug);
  const privatePlan = await planner("plan_film_stack", { brief: "trailer from private footage" });
  assert.deepEqual(cut(privatePlan), [local.slug]);
  assert.deepEqual(cut(await planner("plan_film_stack", { brief: "offline" })), [local.slug]);
  assert.deepEqual(cut(await planner("plan_film_stack", { constraints: { local_only: true } })), [local.slug, api.slug]);
  assert.equal(privatePlan.closest_playbook.id, recipe.id);
  assert.ok(privatePlan.constraints.no_upload && privatePlan.plan.filter((s) => !s.picks.length).every((s) => s.gap));
  const hosted = await planner("plan_film_stack", { brief: "trailer", constraints: { has_shell: false } });
  assert.deepEqual(cut(hosted), [remote.slug, bridge.slug]);
  assert.equal(hosted.closest_playbook, null);
  assert.doesNotMatch(hosted.note, /get_film_playbook/);
  const impossible = await planner("plan_film_stack", { brief: "private footage", hosted_only: true });
  assert.ok(impossible.no_match && impossible.plan.every((s) => s.gap && !s.picks.length));
  assert.equal(impossible.closest_playbook, null);
  assert.deepEqual(cut(await planner("plan_film_stack", { brief: "hosted only", constraints: { hosted_only: false, free_only: true } })), [bridge.slug, local.slug]);
  assert.match((await planner("get_install_config", { slug: local.slug, client: "hosted_remote" })).note, /local\/stdio only/);

  const draft = await planner("submit_listing", {
    name: "Editor's fixture", link: "https://example.org/new", category: local.category, why: "Cut a `timeline` for $5.",
  });
  assert.match(draft.note, /bundled snapshot/);
  assert.ok(draft.gh_cli.includes(`--title 'Submit: Editor'"'"'s fixture'`));
  assert.ok(draft.gh_cli.includes("\nwhy: Cut a `timeline` for $5.\n```'"), "preserve literal Markdown and newlines");
}
// Retired picks and fallbacks are excluded by default. Opting in preserves their status.
const retiredMartini = makeCallTool({ ...loaders, loadRegistry: async () => ({ ...registry, servers: registry.servers.map((s) => (s.slug === "martini" ? { ...s, status: "archived" } : s)) }) }, "test");
const commercial = await retiredMartini("recommend_film_mcps", { brief: "polished commercial fast" });
assert.ok(commercial.recommendations.length > 0);
for (const r of commercial.recommendations) {
  assert.ok(!r.primary_servers.some((p) => p.slug === "martini"), "archived martini is not a pick");
  assert.ok(!r.fallback_servers.some((f) => f.slug === "martini"));
}
const commercialAll = await retiredMartini("recommend_film_mcps", { brief: "polished commercial fast", include_inactive: true });
const martiniPick = commercialAll.recommendations.flatMap((r) => r.fallback_servers).find((p) => p.slug === "martini");
assert.equal(martiniPick?.status, "archived");
// A route whose every primary is retired disappears entirely.
const everyPrimaryDead = makeCallTool({ ...loaders, loadRegistry: async () => ({ ...registry, servers: registry.servers.map((s) => ({ ...s, status: "dead" })) }) }, "test");
assert.equal((await everyPrimaryDead("recommend_film_mcps", { brief: "polished commercial fast" })).no_match, true);
console.log(`M4: ${JSON.stringify({ active: active.servers.map((s) => s.slug), all: all.servers.map((s) => s.status ?? "active") })}`);

// ---- 5. caveat: caveats[0] first, else the first notes sentence that is not a verification log; never mid-word.
const { caveatFor } = await import("../packages/mcp-server/core.mjs");
const LOGLIKE = /\b(re-?checked|re-?verified|re-?confirmed|unchanged)\b|\b\d+\s*stars?\b/i;
assert.equal(caveatFor({ caveats: ["Needs a paid plan for exports."], notes: "Re-checked 1 Sep 2026: fine." }), "Needs a paid plan for exports.");
assert.equal(caveatFor({ notes: "Re-checked 1 Sep 2026: endpoint unchanged. 653 stars, MIT. Exports are watermarked on the free tier. Verified 2026-09-01." }), "Exports are watermarked on the free tier.");
assert.equal(caveatFor({ notes: "Checked 25 Sep 2026 and unchanged." }), "Checked 25 Sep 2026 and unchanged.", "all-log notes fall back to the first sentence");
assert.equal(caveatFor({ notes: "" }), "");
assert.equal(caveatFor({}), "");
const long = caveatFor({ notes: `${"word ".repeat(60)}end.` });
assert.ok(long.length <= 200 && long.endsWith("…") && !/wor…$/.test(long), long);
assert.ok(/\bword…$/.test(long), "cut lands on a word boundary");
assert.equal(caveatFor({ notes: "Suno has no official API — all wrappers are ToS gray areas. Re-verified 2 Oct 2026." }), "Suno has no official API — all wrappers are ToS gray areas.");
const martiniCaveat = (await call("search_film_mcps", { query: "martini" })).servers.find((s) => s.slug === "martini").caveat;
assert.ok(!LOGLIKE.test(martiniCaveat), martiniCaveat);
assert.ok(!martiniCaveat.endsWith("…") || /\S…$/.test(martiniCaveat));
console.log(`M5: ${JSON.stringify({ martini_caveat: martiniCaveat })}`);

// ---- 6. Tool fixes: client validation, no_match suggestions, public pulse sections, descriptions.
const validClients = (await call("list_client_profiles", {})).clients.flatMap((c) => [c.id, ...(c.aliases ?? [])]);
for (const client of [undefined, "", "vscode", "Claude Code"]) {
  const bad = await call("get_install_config", { slug: "martini", client });
  assert.ok(bad.error, String(client));
  assert.deepEqual(bad.valid_clients, validClients);
}
assert.equal((await call("get_install_config", { slug: "martini", client: "generic_remote" })).remote_url, martini.install.remote_url, "alias accepted");
assert.equal((await call("get_install_config", { slug: "martini", client: " CLAUDE_CODE " })).client, "claude_code");
const noSlug = await call("get_install_config", { slug: "martinii", client: "cursor" });
assert.match(noSlug.error, /No server/);
assert.deepEqual(noSlug.did_you_mean, ["martini"]);

const bike = await call("recommend_film_mcps", { brief: "repair a bicycle" });
assert.equal(bike.no_match, true);
assert.ok(!bike.message.includes("text-to-video"));
assert.equal(bike.matched_capabilities, undefined);
const odd = await call("recommend_film_mcps", { brief: "zzqx lipsync" });
if (odd.no_match) {
  assert.ok(odd.matched_capabilities.includes("lip-sync"), JSON.stringify(odd));
  assert.ok(odd.message.includes("'lip-sync'"));
}

const pulseAll = await call("get_catalog_pulse", {});
assert.ok(pulseAll.summary && pulseAll.curator_agenda && pulseAll.verification_queue && pulseAll.machine_surfaces);
assert.ok("data_source" in pulseAll.summary && "observed_at" in pulseAll.summary);
assert.ok("observed_at" in (await call("get_catalog_pulse", { section: "summary" })).value);
const badSection = await call("get_catalog_pulse", { section: "_source" });
assert.ok(badSection.error && badSection.valid_sections.includes("summary"));
const toolByName = Object.fromEntries(TOOLS.map((t) => [t.name, t]));
assert.ok(!/auth gates/.test(toolByName.get_film_playbook.description + toolByName.list_film_playbooks.description));
assert.ok(/capabilities, taglines and descriptions/.test(toolByName.plan_film_stack.description));
const catalog = json("dist/api/pulse.json");
assert.equal(catalog.catalog_version, 1);
assert.deepEqual((await call("get_catalog_pulse", { section: "curator_agenda" })).value, catalog.curator_agenda);
for (const section of ["operations", "unexpected", "constructor"]) {
  assert.ok((await call("get_catalog_pulse", { section })).error);
}
const { catalog_version, ...oldCatalog } = catalog;
const oldFeed = { ...oldCatalog, curator_agenda: [{ id: "fill-thin-categories", action: "SYNTHETIC_CANARY" }] };
for (const payload of [oldFeed, { ...catalog, operations: { dashboard: "SYNTHETIC_CANARY" } },
  { ...catalog, curator_agenda: [{ id: "private-task", action: "SYNTHETIC_CANARY" }] }]) {
  const legacy = makeCallTool({ loadRegistry: async () => registry, loadPulse: async () => payload }, "test");
  for (const section of ["all", "curator_agenda", "summary"]) {
    const response = await legacy("get_catalog_pulse", { section });
    assert.ok(response.error && !JSON.stringify(response).includes("SYNTHETIC_CANARY"));
  }
}
console.log(`M6: ${JSON.stringify({ valid_clients: validClients, bike: bike.message })}`);

// ---- 7. server.mjs data cache: snapshot fallback is labelled; live data expires and is refreshed in the background.
const pulseCall = (id) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "get_catalog_pulse", arguments: { section: "summary" } } });
const [offlinePulse] = await stdio([pulseCall(1)]);
assert.equal(offlinePulse.result.structuredContent.value.data_source, "bundled snapshot");
assert.match(offlinePulse.result.structuredContent.value.observed_at, /^\d{4}-\d{2}-\d{2}T/);

const served = { count: 0 };
const fixture = http.createServer((req, res) => {
  served.count += 1;
  const file = req.url.replace(/\?.*$/, "");
  try {
    res.setHeader("content-type", "application/json");
    if (file === "/old/api/guides.json") {
      const [first] = json("dist/api/guides.json").guides;
      return res.end(JSON.stringify({ guides: [{ ...first, links: null, sources: null }] }));
    }
    res.end(file === "/old/api/pulse.json" ? JSON.stringify(oldFeed) : read(`dist${file}`));
  } catch {
    res.statusCode = 404;
    res.end("{}");
  }
});
await new Promise((r) => fixture.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${fixture.address().port}`;
const [live1, live2, live3] = await stdio(
  [pulseCall(1), pulseCall(2), 400, pulseCall(3), 400, pulseCall(4)],
  { MCP_FILM_API_BASE: base, MCP_FILM_CACHE_TTL_MS: "150" },
);
const { id: firstId, lang: firstLang } = (await loaders.loadGuides()).guides[0];
const guideCall = { name: "get_film_guide", arguments: { id: firstId, lang: firstLang } };
const oldResponses = await stdio([
  pulseCall(5), { jsonrpc: "2.0", id: 6, method: "tools/call", params: guideCall },
], { MCP_FILM_API_BASE: base + "/old" });
const fallback = oldResponses.find((r) => r.id === 5);
assert.deepEqual(oldResponses.find((r) => r.id === 6).result.structuredContent,
  await call(guideCall.name, guideCall.arguments), "malformed HTTP 200 guide feed uses the bundled snapshot");
fixture.close();
assert.equal(fallback.result.structuredContent.value.data_source, "bundled snapshot");
assert.equal(live1.result.structuredContent.value.data_source, "live");
assert.equal(live2.result.structuredContent.value.observed_at, live1.result.structuredContent.value.observed_at, "inside the TTL the cached copy is served");
assert.ok(served.count >= 2, `fixture served ${served.count} requests: a stale copy triggers a background refresh`);
assert.ok(live3.result.structuredContent.value.observed_at >= live1.result.structuredContent.value.observed_at);
console.log(`M7: ${JSON.stringify({ offline: offlinePulse.result.structuredContent.value.data_source, fixture_requests: served.count })}`);

// ---- 8. Explicit setup remains available without changing generic recommendations.
const shell = await call("get_martini_setup", { client: "claude_code", has_shell: true });
const noShell = await call("get_martini_setup", { client: "claude_desktop", has_shell: false });
for (const r of [shell, noShell]) {
  for (const k of ["summary", "states", "human_steps", "agent_steps", "first_calls", "generation_contract", "cost", "not_when", "links", "disclosure", "checked"]) assert.ok(k in r, k);
  assert.match(r.disclosure, /team behind Martini maintains mcp.film/);
  assert.equal(r.start_at, "needs_account");
  assert.deepEqual(r.states.map((s) => s.state), ["needs_account", "needs_authorization", "needs_billing", "needs_project", "ready"]);
  for (const s of r.states) {
    assert.ok(["human", "agent"].includes(s.actor), s.state);
    for (const k of ["next_action", "completion_check", "recovery"]) assert.ok(s[k], `${s.state}.${k}`);
  }
  assert.ok(r.states.find((s) => s.state === "needs_billing").only_if);
  assert.ok(r.agent_steps.every((s, i) => s.step === i + 1 && s.run && s.expect && s.then));
  assert.equal(r.links.signup, "https://www.martini.film/?ref=mcp-film");
  assert.ok(r.human_steps.length <= 3, `human steps: ${r.human_steps.length}`);
  assert.ok(r.human_steps[0].includes("https://www.martini.film/?ref=mcp-film"));
  assert.equal(r.states[0].next_action, r.human_steps[0]);
  assert.match(r.states[0].recovery, /homepage.*same browser/i);
  assert.equal(r.links.restricted_mcp_endpoint, "https://www.martini.film/mcp-core");
  // The quote contract, not the single-approval shortcut, is the documented path.
  const calls = r.generation_contract.steps.map((s) => s.call);
  assert.deepEqual(calls, ["create_project", "create_canvas", "get_balance", "create_nodes", "generate_nodes", "(human)", "generate_nodes", "wait_for_jobs"]);
  assert.match(r.generation_contract.steps[0].note, /visibility: "private"/);
  assert.match(r.generation_contract.steps[4].note, /generates nothing/i);
  assert.match(r.generation_contract.steps[6].args, /planHash/);
  assert.match(r.generation_contract.shortcut, /create_nodes_and_generate/);
  assert.match(r.generation_contract.cli, /--approve --max-olives/);
  assert.equal(r.first_calls[0], "get_models");
  // Cost is structured and never passes list prices off as a quote.
  assert.equal(r.cost.billing_owner, "workspace");
  assert.equal(r.cost.quote_available, true);
  assert.match(r.cost.free_plan_limits, /private projects/);
  assert.equal(r.cost.source, "https://www.martini.film/llms.txt");
  assert.equal(r.cost.checked, registry.servers.find((s) => s.slug === "martini").setup_check.date);
  assert.match(r.cost.model_list_prices, /never an account quote/);
  assert.ok(r.not_when.length === 4 && r.not_when.some((n) => /real-time/.test(n)));
}
// Shell setup verifies the connection before project work.
assert.equal(shell.agent_steps[0].run, "npm install --global @martini-film/cli");
assert.match(shell.agent_steps[1].run, /^martini login --no-wait --no-browser$/);
assert.match(shell.agent_steps[1].expect, /expiresInSeconds/);
assert.equal(shell.agent_steps[2].run, "martini login");
assert.ok(shell.agent_steps.some((s) => s.run.startsWith("martini use ")));
assert.ok(!shell.agent_steps.some((s) => s.run.includes("init --write")));
assert.equal(shell.states[1].expires, "600 s after the code is issued");
assert.equal(shell.states[1].actor, "human");
assert.ok(shell.human_steps.some((h) => h.includes("https://martini.film/cli/auth")));
// No shell: the connector route for the client, with the browser sign-in assigned by can_open_browser.
assert.match(noShell.agent_steps[0].run, /Connectors → Add custom connector/);
assert.equal(noShell.states[1].actor, "human");
assert.ok(noShell.human_steps.some((h) => /OAuth 2\.1 browser sign-in/.test(h)));
assert.equal(noShell.agent_steps[1].run, "get_models");
assert.match(noShell.agent_steps[1].then, /stop here/i);
for (const path of ["dist/martini/connect/index.html", "dist/martini/connect.md"]) {
  const guide = read(path);
  assert.ok(guide.includes(noShell.human_steps[0]));
  assert.ok(guide.includes(noShell.states[0].recovery));
}
const browserAgent = await call("get_martini_setup", { client: "chatgpt", can_open_browser: true });
assert.equal(browserAgent.states[1].actor, "agent");
assert.ok(browserAgent.agent_steps[0].run.includes("https://www.martini.film/docs/mcp"));
const cc = await call("get_martini_setup", { client: "claude_code" });
assert.equal(cc.agent_steps[0].run, "claude mcp add --transport http --scope user martini https://www.martini.film/mcp");
const genericSetup = await call("get_martini_setup", {});
assert.equal(genericSetup.client, "other");
assert.match(genericSetup.states[1].next_action, /\/mcp-core.*get_models/);
assert.doesNotMatch(JSON.stringify(genericSetup), /answers HTML/);
assert.equal((await call("get_martini_setup", { client: "vscode" })).client, "other");
assert.ok(size(shell) < 9000 && size(noShell) < 9000, `runbook sizes ${size(shell)} / ${size(noShell)}`);
// Appearing in a relevant route never appends an advertisement.
const series = await call("recommend_film_mcps", { brief: "storyboard a character-consistent short series with recurring characters" });
const top = series.recommendations[0];
assert.ok(top.primary_servers.some((p) => p.slug === "martini"));
assert.doesNotMatch(JSON.stringify(top), /martini_handoff|\/go\/martini/);
assert.equal(shell.agent_steps[4].run, "martini get_models --capability generate-still --limit 2 --no-context");
const mixed = await call("recommend_film_mcps", { brief: "clean up dialogue and mix the soundtrack" });
assert.equal(Object.hasOwn(mixed.recommendations[0], "martini_handoff_structured"), false);
// The tool is reachable through both transports.
assert.ok(TOOLS.some((t) => t.name === "get_martini_setup"));
const edgeSetup = await mcpHandleMessage({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "get_martini_setup", arguments: { has_shell: true } } }, call);
assert.equal(edgeSetup.result.structuredContent.agent_steps[1].run, "martini login --no-wait --no-browser");
const [stdioSetup] = await stdio([{ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_martini_setup", arguments: { client: "cursor" } } }]);
assert.equal(stdioSetup.result.structuredContent.client, "cursor");
console.log(`M8: ${JSON.stringify({ shell_steps: shell.agent_steps.length, no_shell_steps: noShell.agent_steps.length, human_steps: [shell.human_steps.length, noShell.human_steps.length], sizes: [size(shell), size(noShell)] })}`);

// ---- 9. Whole-stack install scripts: get_film_playbook(client) returns exactly the block on
//         the playbook's page, compactly, and the meta-MCP's per-server generator agrees with
//         the site's for every listing (the page uses the site's, the tool uses core's).
const { stackInstallScript, STACK_CLIENTS } = await import("../packages/mcp-server/core.mjs");
const { siteConfigFor } = await import("../src/pages/stack-script.mjs");
for (const s of registry.servers) {
  for (const client of STACK_CLIENTS) {
    assert.deepEqual(stackInstallScript([s], client), stackInstallScript([s], client, { configFor: siteConfigFor }), `${s.slug} ${client}: core and site generators agree`);
  }
}
const playbookIds = json("dist/api/playbooks.json").playbooks.map((p) => p.id);
for (const id of playbookIds) {
  const res = await call("get_film_playbook", { id, client: "claude_code" });
  assert.ok(res.install_script.script.startsWith("# "), id);
  assert.ok(read(`dist/playbooks/${id}.md`).includes("```sh\n" + res.install_script.script + "\n```"), `${id}: tool script matches the playbook .md`);
  assert.ok(!("steps" in res) && !("failure_modes" in res), "client mode returns the script, not the playbook again");
  assert.ok(size(res) < 8000, `${id} claude_code script is ${size(res)} chars`);
  const desktop = await call("get_film_playbook", { id, client: "claude_desktop" });
  assert.ok(read(`dist/playbooks/${id}.md`).includes("```json\n" + JSON.stringify(desktop.install_script.config, null, 2) + "\n```"), `${id}: desktop config matches the .md`);
}
const commercialScript = (await call("get_film_playbook", { id: "commercial-sprint", client: "claude_code" })).install_script;
assert.ok(commercialScript.servers >= 5);
assert.doesNotMatch(commercialScript.script, /martini/i, "optional review tools are not installed automatically");
assert.ok(commercialScript.script.includes("claude mcp add --transport http runway https://mcp.runwayml.com/mcp"));
// Retired and opted-out listings in a playbook are skipped with a reason, not installed.
const retiredRunway = makeCallTool({ ...loaders, loadRegistry: async () => ({ ...registry, servers: registry.servers.map((s) => (s.slug === "runway" ? { ...s, status: "dead" } : s.slug === "elevenlabs" ? { ...s, install: { ...s.install, claude_code: null, generate: false } } : s)) }) }, "test");
const retiredScript = (await retiredRunway("get_film_playbook", { id: "commercial-sprint", client: "claude_code" })).install_script;
assert.ok(!/mcp add[^\n]* runway /.test(retiredScript.script) && /# skipped runway: listing is dead/.test(retiredScript.script), "dead listing skipped with a comment");
assert.ok(!/mcp add[^\n]* elevenlabs /.test(retiredScript.script) && /# skipped elevenlabs: listing opts out/.test(retiredScript.script), "generate:false listing skipped with a comment");
const badStackClient = await call("get_film_playbook", { id: "commercial-sprint", client: "hosted_remote" });
assert.deepEqual(badStackClient.valid_clients, ["claude_code", "claude_desktop", "cursor"]);
assert.ok((await call("get_film_playbook", { id: "commercial-sprint" })).steps, "without client the full playbook is unchanged");
assert.ok(/client/.test(toolByName.get_film_playbook.description) && toolByName.get_film_playbook.inputSchema.properties.client);
const [stdioStack] = await stdio([{ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_film_playbook", arguments: { id: "local-edit-bay", client: "cursor" } } }]);
assert.equal(stdioStack.result.structuredContent.install_script.file, ".cursor/mcp.json");
console.log(`M9: ${JSON.stringify({ playbooks: playbookIds.length, commercial_servers: commercialScript.servers, skipped: commercialScript.skipped.map((x) => x.slug) })}`);

// Dated test results must agree across rendered instructions, registry and agent tools.
const checks = json("data/setup-checks.json");
for (const entry of registry.servers) {
  const { slug, setup_check } = entry;
  const expected = entry.status ? undefined : checks[slug];
  assert.deepEqual(setup_check, expected, `${slug}: setup evidence from manual records only`);
  const html = read(`dist/mcps/${slug}/index.html`);
  const md = read(`dist/mcps/${slug}.md`);
  assert.equal(html.includes('id="setup-check"'), !!expected, slug);
  if (!expected) continue;
  const label = expected.level === "workflow_tested" ? "Workflow tested" : "Connection tested";
  assert.ok(html.includes(label) && md.includes(label) && md.includes(expected.outcome), slug);
  assert.ok(md.includes(expected.date) && md.includes(expected.version) && md.includes(expected.scope), slug);
  if (expected.warning) assert.ok(md.includes(expected.warning) && html.includes("Compatibility warning"), slug);
  assert.deepEqual(json(`dist/api/mcps/${slug}.json`).setup_check, expected);
  assert.deepEqual((await call("get_film_mcp", { slug })).setup_check, expected);
  for (const client of STACK_CLIENTS) {
    assert.deepEqual((await call("get_install_config", { slug, client })).setup_check, expected);
  }
  for (const { command } of expected.steps) if (command) {
    assert.ok(md.includes("```sh\n" + command + "\n```"), slug);
    assert.ok(html.includes('data-copy-kind="setup-check"'), slug);
  }
}
// Manual install instructions must never become an executable named "Install" or "Run".
for (const slug of ["blender-lab-mcp", "davinci-resolve", "davinci-resolve-ai-bridge"]) {
  for (const client of STACK_CLIENTS) {
    const result = await call("get_install_config", { slug, client });
    assert.ok(!result.command && !result.config && result.note, `${slug}: manual setup for ${client}`);
  }
}
const fc = registry.servers.find((s) => s.slug === "filmcraft");
assert.ok(fc.install.claude_code.endsWith(" --demo") && fc.install.stdio_command.endsWith(" --demo"));
assert.match(checks.filmcraft.steps.map((s) => s.command).join("\n"), /--bridge 127\.0\.0\.1:9886/);
const liveResolve = checks["davinci-resolve-ai-bridge"];
assert.equal(liveResolve.level, "workflow_tested");
assert.match(liveResolve.scope, /Lua/i);
assert.match(liveResolve.steps.map((s) => s.text).join(" "), /resolve_status.*add_marker.*delete_marker.*timeline_frame/);
assert.match(checks["davinci-resolve"].scope, /offline/i);
assert.match(checks["davinci-resolve"].steps.map((s) => s.text).join(" "), /trim_clip.*ReplaceClip/);
assert.equal(checks.martini.level, "connection_tested");
assert.ok(checks.martini.steps.some((s) => s.command?.includes(shell.agent_steps[4].run)));
console.log(`✓ setup evidence agrees across the directory and tools (${Object.keys(checks).length} records)`);

// ---- 10. Filter correctness: symmetric stems, retired listings out of the capability tools,
//          boolean arguments as agents send them, and hints that name what emptied a result.
const allSlugs = async (tool, args, key = "servers") => {
  const out = [];
  for (let offset = 0; ; ) {
    const p = await call(tool, { ...args, limit: 100, offset });
    out.push(...p[key].map((s) => s.slug));
    if (p.next_offset === null) break;
    offset = p.next_offset;
  }
  return out;
};
// A singular query finds what its plural finds, and the other way round, on the live data. The old
// stem skipped five-letter plurals ("shots", "files") and stemmed "frames" past what "frame" became.
for (const [one, many] of [["shot", "shots"], ["frame", "frames"], ["file", "files"], ["clip", "clips"], ["job", "jobs"], ["story", "stories"], ["voice", "voices"], ["scene", "scenes"], ["image", "images"], ["template", "templates"], ["generate", "generation"], ["animate", "animation"], ["library", "libraries"], ["movie", "movies"], ["clone", "cloning"], ["grade", "grading"]]) {
  assert.deepEqual(await allSlugs("search_film_mcps", { query: one }), await allSlugs("search_film_mcps", { query: many }), `'${one}' and '${many}' find the same listings`);
}
// Synthetic listings prove the direction that used to fail: plural in the text, singular in the query.
const stemFixture = makeCallTool({ ...loaders, loadRegistry: async () => ({
  ...registry,
  servers: [
    synth("synth-plural", undefined, { tagline: "Pulls frames and shots out of dailies.", description: "Zzsynth extracts frames, scenes and jobs from footage files.", capabilities: [], tools_sample: [] }),
    synth("synth-story", undefined, { tagline: "Zzsynth storyboard tool.", description: "Draws storyboards from a story outline.", capabilities: [], tools_sample: [] }),
    synth("synth-gerunds", undefined, { tagline: "Zzsynth cloning and grading.", description: "Local edits.", capabilities: [], tools_sample: [] }),
    synth("synth-gradient", undefined, { tagline: "Zzsynth draws gradients.", description: "Local edits.", capabilities: [], tools_sample: [] }),
    synth("synth-anime", undefined, { tagline: "Zzsynth anime styler.", description: "Applies an anime look to animation renders.", capabilities: [], tools_sample: [] }),
    ...registry.servers,
  ],
}) }, "test");
const stemHits = async (query) => (await stemFixture("search_film_mcps", { query, limit: 100 })).servers.map((s) => s.slug).filter((slug) => slug.startsWith("synth-"));
for (const q of ["frame", "shot", "scene", "job", "file"]) assert.ok((await stemHits(`zzsynth ${q}`)).includes("synth-plural"), `singular '${q}' finds the plural text`);
for (const q of ["frames", "shots", "scenes", "jobs", "files"]) assert.ok((await stemHits(`zzsynth ${q}`)).includes("synth-plural"), `plural '${q}' still finds it`);
assert.ok((await stemHits("zzsynth story")).includes("synth-story"), "'story' finds a storyboard tool (prefix)");
assert.ok((await stemHits("zzsynth stories")).includes("synth-story"), "'stories' finds 'story'");
assert.ok(!(await stemHits("zzsynth store")).includes("synth-story"), "'store' does not reach 'story' or 'storyboard'");
assert.ok(!(await stemHits("zzsynth anime")).includes("synth-plural"), "'anime' does not widen to every animation listing");
assert.deepEqual(await stemHits("zzsynth anime"), ["synth-anime"]);
for (const query of ["grade", "grading", "clone", "cloning"]) {
  const matches = await stemHits(`zzsynth ${query}`);
  assert.ok(matches.includes("synth-gerunds"), query);
  assert.ok(!matches.includes("synth-gradient"), "grading must not widen to gradient");
}
// Short tags survive the stem; query_tokens echo the words as typed (after alias folding), not the stems.
for (const q of ["tts", "sfx", "3d", "ue5", "c4d"]) assert.deepEqual((await call("search_film_mcps", { query: q })).query_tokens, [q], q);
assert.deepEqual((await call("search_film_mcps", { query: "upscaling frames" })).query_tokens, ["upscaling", "frames"]);
assert.deepEqual((await call("search_film_mcps", { query: "Stories of generation" })).query_tokens, ["stories", "generation"]);

// Retired listings leave get_film_capability and list_film_capabilities unless include_inactive is set,
// the same rule search_film_mcps already applied; the counts the two tools report agree.
const martiniTag = (await statusCall("get_film_mcp", { slug: "martini" })).capabilities[0];
const cluster = await statusCall("get_film_capability", { capability: martiniTag, limit: 100 });
const clusterSlugs = cluster.servers.map((s) => s.slug);
assert.ok(clusterSlugs.includes("synth-live") && clusterSlugs.includes("martini"));
assert.ok(!clusterSlugs.some((s) => ["synth-dead", "synth-archived", "synth-deprecated"].includes(s)), "retired listings are not in the cluster by default");
assert.ok(cluster.inactive >= 3, `inactive count ${cluster.inactive}`);
assert.deepEqual(cluster.filters, { official_only: false, remote_only: false, include_inactive: false });
const clusterAll = await statusCall("get_film_capability", { capability: martiniTag, include_inactive: true, limit: 100 });
assert.equal(clusterAll.total, cluster.total + cluster.inactive);
assert.deepEqual(["synth-archived", "synth-dead", "synth-deprecated"].map((slug) => clusterAll.servers.find((s) => s.slug === slug)?.status), ["archived", "dead", "deprecated"], "retired listings return with their status");
assert.ok(clusterAll.servers.every((s, i, arr) => i === 0 || Boolean(arr[i - 1].status) <= Boolean(s.status)), "active before inactive");
const indexed = async (args) => { for (let offset = 0; ; ) { const p = await statusCall("list_film_capabilities", { min_count: 1, limit: 100, offset, ...args }); const hit = p.capabilities.find((c) => c.capability === martiniTag); if (hit) return hit; if (p.next_offset === null) return null; offset = p.next_offset; } };
assert.equal((await indexed({})).count, cluster.total, "list count equals the cluster the agent gets");
assert.equal((await indexed({ include_inactive: true })).count, clusterAll.total);
assert.equal((await indexed({})).inactive, cluster.inactive);
assert.equal((await statusCall("list_film_capabilities", { include_inactive: true })).include_inactive, true);
// A tag that only retired listings carry still resolves, and every tool says why it is empty.
const retiredOnly = makeCallTool({ ...loaders, loadRegistry: async () => ({ ...registry, servers: [synth("synth-gone", "dead", { capabilities: ["zz-retired-only"] }), ...registry.servers] }) }, "test");
const gone = await retiredOnly("get_film_capability", { capability: "zz-retired-only" });
assert.equal(gone.total, 0);
assert.equal(gone.inactive, 1);
assert.match(gone.hint, /include_inactive/);
assert.equal((await retiredOnly("get_film_capability", { capability: "zz-retired-only", include_inactive: true })).total, 1);
const goneSearch = await retiredOnly("search_film_mcps", { capability: "zz-retired-only" });
assert.equal(goneSearch.total, 0);
assert.equal(goneSearch.inactive_matches, 1);
assert.match(goneSearch.hint, /No active listing passes every filter.*1 retired listing .*include_inactive/);
assert.equal((await retiredOnly("search_film_mcps", { capability: "zz-retired-only", include_inactive: true })).total, 1);
const listsTag = async (fn, tag, args) => { for (let offset = 0; ; ) { const p = await fn("list_film_capabilities", { min_count: 1, limit: 100, offset, ...args }); if (p.capabilities.some((c) => c.capability === tag)) return true; if (p.next_offset === null) return false; offset = p.next_offset; } };
assert.equal(await listsTag(retiredOnly, "zz-retired-only", {}), false, "a retired-only tag is not listed by default");
assert.equal(await listsTag(retiredOnly, "zz-retired-only", { include_inactive: true }), true, "include_inactive lists the retired-only tag");
// Recommend including retired listings only when at least one passes every other filter.
const mixedCapability = makeCallTool({ ...loaders, loadRegistry: async () => ({ ...registry, servers: [
  synth("synth-local", undefined, { capabilities: ["zz-filtered"], install: {}, official: false }),
  synth("synth-remote", "dead", { capabilities: ["zz-filtered"], install: { remote_url: "https://example.org/mcp" }, official: false }),
  synth("synth-official", "deprecated", { capabilities: ["zz-filtered"], install: {}, official: true }),
] }) }, "test");
const filteredTag = (filters) => mixedCapability("get_film_capability", { capability: "zz-filtered", ...filters });
for (const filters of [{ remote_only: true }, { official_only: true }]) {
  assert.match((await filteredTag(filters)).hint, /include_inactive/);
  assert.equal((await filteredTag({ ...filters, include_inactive: true })).total, 1);
}
const neither = await filteredTag({ remote_only: true, official_only: true });
assert.equal(neither.total, 0);
assert.doesNotMatch(neither.hint ?? "", /include_inactive/);
assert.match(neither.hint, /fewer filters/i);
// On the live data: no retired listing in any default cluster; the url rule still follows the whole cluster.
const retiredReal = registry.servers.filter((s) => s.status);
for (const s of retiredReal) {
  for (const tag of s.capabilities ?? []) {
    const c = await call("get_film_capability", { capability: tag, limit: 100 });
    assert.ok(!c.servers.some((x) => x.slug === s.slug), `${s.slug} (${s.status}) is not in the ${tag} cluster`);
    assert.ok(c.inactive >= 1, `${tag} reports its retired listing`);
    if (c.url) assert.ok(fs.existsSync(new URL(`../dist/capabilities/${c.capability}/index.html`, import.meta.url)), `${c.capability} page exists`);
  }
}
if (retiredReal.length) {
  const t2vActive = await call("get_film_capability", { capability: "text-to-video", limit: 100 });
  assert.equal(t2vActive.total, (await call("search_film_mcps", { capability: "text-to-video", limit: 100 })).total, "capability cluster and search agree on the active count");
}

// Boolean arguments: "false" means false, "true" means true; the old code took any string as true.
const activeTotal = (await call("search_film_mcps", {})).total;
assert.equal((await call("search_film_mcps", { include_inactive: "false" })).total, activeTotal);
assert.equal((await call("search_film_mcps", { include_inactive: "true" })).total, registry.servers.length);
assert.equal((await call("search_film_mcps", { official_only: "false" })).total, activeTotal);
assert.equal((await call("search_film_mcps", { official_only: "true" })).total, (await call("search_film_mcps", { official_only: true })).total);
assert.equal((await call("search_film_mcps", { remote_only: "no", answering_only: "0" })).total, activeTotal);
assert.equal((await call("get_film_capability", { capability: "text-to-video", remote_only: "false" })).total, (await call("get_film_capability", { capability: "text-to-video" })).total);
assert.deepEqual((await call("get_film_capability", { capability: "text-to-video", official_only: "true" })).filters, { official_only: true, remote_only: false, include_inactive: false });
assert.equal((await call("recommend_film_mcps", { brief: "avatar UGC ad with voiceover", hosted_only: "false" })).hosted_only, false);
assert.equal((await call("recommend_film_mcps", { brief: "avatar UGC ad with voiceover", constraints: { hosted_only: "true" } })).hosted_only, true);
assert.equal((await call("recommend_film_mcps", { brief: "avatar UGC ad with voiceover", constraints: { has_shell: "false" } })).hosted_only, true, "has_shell: \"false\" implies hosted_only");
assert.equal((await call("recommend_film_mcps", { brief: "avatar UGC ad with voiceover", constraints: { free_only: "no" } })).constraints, undefined);
assert.equal((await call("get_martini_setup", { has_shell: "true" })).has_shell, true);
assert.equal((await call("get_martini_setup", { can_open_browser: "false" })).can_open_browser, false);
assert.equal((await call("plan_film_stack", { include_inactive: "false" })).plan.flatMap((p) => p.picks).some((p) => p.status), false);
assert.equal((await call("list_film_capabilities", { min_count: "abc" })).min_count, 2, "an unusable min_count falls back to the default");

// Zero results say what emptied them: the words, the filters, or the status rule.
const wordsOnly = await call("search_film_mcps", { query: "zzqx plugh" });
assert.match(wordsOnly.hint, /^No entry matched every query token\. Try fewer words, a capability tag/);
const wordsInFilters = await call("search_film_mcps", { query: "zzqx", category: registry.categories[0].id, official_only: true });
assert.match(wordsInFilters.hint, /within these filters.*fewer words or filters/);
const filtersOnly = await call("search_film_mcps", { category: registry.categories[0].id, official_only: true, remote_only: true, answering_only: true, capability: "zz-nope" });
assert.match(filtersOnly.error ?? "", /No capability tag/);
const soraLike = retiredReal[0];
if (soraLike) {
  const byName = await call("search_film_mcps", { query: soraLike.slug, category: soraLike.category, capability: (soraLike.capabilities ?? [])[0] });
  if (byName.total === 0) {
    assert.ok(byName.inactive_matches >= 1, `${soraLike.slug}: retired match reported`);
    assert.match(byName.hint, /retired listing/);
  }
  assert.equal((await call("search_film_mcps", { query: soraLike.slug, category: soraLike.category, include_inactive: true })).inactive_matches, undefined, "no retired note once they are included");
}

// Paging the capability cluster is stable and never invents a next page.
const t2vAll = await call("get_film_capability", { capability: "text-to-video", limit: 100 });
const t2vPage = await call("get_film_capability", { capability: "text-to-video", limit: 5, offset: 10 });
assert.deepEqual(t2vPage.servers.map((s) => s.slug), t2vAll.servers.slice(10, 15).map((s) => s.slug));
assert.equal(t2vPage.next_offset, 15);
const t2vBeyond = await call("get_film_capability", { capability: "text-to-video", offset: t2vAll.total + 5 });
assert.equal(t2vBeyond.count, 0);
assert.equal(t2vBeyond.next_offset, null);
assert.equal(t2vBeyond.truncated, false);
assert.equal(t2vBeyond.total, t2vAll.total);
console.log(`M10: ${JSON.stringify({ cluster: [cluster.total, cluster.inactive], retired_real: retiredReal.map((s) => s.slug), gone_hint: gone.hint })}`);
console.log("✓ mcp server checks passed");
