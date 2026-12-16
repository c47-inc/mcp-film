import { foldSearchText, scoreRecommendations, searchQuery } from "./recommend-score.mjs";

/**
 * core.mjs — pure directory logic shared by the stdio server (server.mjs) and
 * the mcp.film edge worker's hosted /mcp endpoint.
 *
 * No node imports and no I/O of its own: data access is injected as loaders so
 * the stdio server can fall back to bundled snapshots while the edge worker
 * reads the site's own static JSON. build.mjs inlines this file into
 * _worker.js by stripping the `export ` keywords, so keep every export a
 * top-of-line `export const` / `export function`.
 */

export const REPO = "c47-inc/mcp-film";

// MCP protocol revisions this server speaks, newest first. Per spec a server
// answers an unknown offered version with the latest it supports.
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];

export function negotiateProtocolVersion(offered) {
  return PROTOCOL_VERSIONS.includes(offered) ? offered : PROTOCOL_VERSIONS[0];
}

// Shown to the agent once, at initialize. Keep it under ~600 characters.
export const SERVER_INSTRUCTIONS = [
  "mcp.film is a curated directory of MCP servers for AI filmmaking.",
  "Start with recommend_film_mcps(brief): ranked routes plus the first servers to connect.",
  "Use search_film_mcps only with a query or a category/capability filter; results are paged (limit 20) and compact. get_film_mcp returns one full entry.",
  "Call get_film_guide() to discover workflow guides and their available languages.",
  "get_install_config needs a client id from list_client_profiles.",
  "Dead, archived and deprecated listings are hidden unless include_inactive is true.",
].join(" ");

// Same icon as the registry entry's server.json (public/icon-512.png, from favicon.svg).
export const SERVER_ICON = { src: "https://mcp.film/assets/icon-512.png", mimeType: "image/png", sizes: ["512x512"] };

export function initializeResult(offered, version) {
  return {
    protocolVersion: negotiateProtocolVersion(offered),
    capabilities: { tools: {} },
    serverInfo: { name: "mcp-film", title: "mcp.film directory", version, websiteUrl: "https://mcp.film", icons: [SERVER_ICON] },
    instructions: SERVER_INSTRUCTIONS,
  };
}

// Every tool result goes out twice per the MCP spec: as compact JSON text for
// clients that only read content[], and as structuredContent for those that
// parse it. Pretty-printing cost ~30% of every response and bought nothing.
export function toolResult(result) {
  return {
    content: [{ type: "text", text: JSON.stringify(result) }],
    structuredContent: result,
    isError: Boolean(result?.error),
  };
}

// Paging for list tools: never return the whole catalogue by accident.
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

function pageArgs(args, fallback = DEFAULT_LIMIT) {
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(args.limit) || fallback)));
  const offset = Math.max(0, Math.floor(Number(args.offset) || 0));
  return { limit, offset };
}

function paged(list, args, fallback = DEFAULT_LIMIT) {
  const { limit, offset } = pageArgs(args, fallback);
  const page = list.slice(offset, offset + limit);
  const next = offset + page.length;
  const truncated = next < list.length;
  return { page, meta: { count: page.length, total: list.length, limit, offset, next_offset: truncated ? next : null, truncated } };
}

// Optional registry fields (a listing can be retired without being deleted).
const INACTIVE = new Set(["dead", "archived", "deprecated"]);
const isActive = (s) => !INACTIVE.has(s?.status);
const withStatus = (out, s) => (s?.status ? { ...out, status: s.status } : out);

// Boolean tool arguments as agents send them: true/false, but also "true"/"false", "yes"/"no",
// "1"/"0". Before this, include_inactive: "false" opted *in* and official_only: "false" filtered.
// null/undefined stay unset; any other value keeps its JavaScript truthiness.
const FLAG_WORDS = new Map([["true", true], ["yes", true], ["1", true], ["on", true], ["false", false], ["no", false], ["0", false], ["off", false], ["", false]]);
function flag(v) {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") return Boolean(v);
  const k = v.trim().toLowerCase();
  return FLAG_WORDS.has(k) ? FLAG_WORDS.get(k) : true;
}

// Notes mix the caveat that bites with the curator's verification log
// ("re-checked 21 Sep 2026", "653 stars"). The compact caveat is the explicit
// caveats[0] when the entry has one, else the first sentence of notes that does
// not read like a log line; failing that, the first sentence. Never cut mid-word.
const LOG_LINE = /\b(re-?checked|re-?verified|re-?confirmed|checked|verified|confirmed|unchanged)\b|\b\d[\d,]*\s*stars?\b|★|\b\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{4}\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}\b|\b\d{4}-\d{2}-\d{2}\b/i;

function clipWords(text, max = 200) {
  const t = String(text ?? "").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const at = cut.lastIndexOf(" ");
  return `${(at > max / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:(-]+$/, "")}…`;
}

export function caveatFor(s) {
  if (Array.isArray(s?.caveats) && typeof s.caveats[0] === "string" && s.caveats[0].trim()) return clipWords(s.caveats[0]);
  const notes = String(s?.notes ?? "").trim();
  if (!notes) return "";
  const sentences = notes.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/).map((x) => x.trim()).filter(Boolean);
  const caveat = sentences.find((x) => !LOG_LINE.test(x)) ?? sentences[0] ?? "";
  return clipWords(caveat);
}

const compact = (s) => withStatus({
  slug: s.slug,
  url: `https://mcp.film/mcps/${s.slug}/`,
  verified: s.verified,
  caveat: caveatFor(s),
  name: s.name,
  vendor: s.vendor,
  official: s.official,
  category: s.category,
  tagline: s.tagline,
  pricing: s.pricing,
  remote: Boolean(s.install?.remote_url),
  // Strongest machine check that passed recently (endpoint_answered > package_resolves > docs_checked).
  ...(s.evidence ? { evidence: s.evidence } : {}),
  capabilities: s.capabilities,
}, s);

// One line per pick: the registry entry (looked up by slug) supplies the
// fields the recommendation doc does not carry.
const compactPick = (p, bySlug) => {
  const s = bySlug?.get(p.server?.slug) ?? {};
  const out = withStatus({
    slug: p.server?.slug,
    name: p.server?.name,
    role: p.role,
    why: p.why,
    remote: p.server?.remote,
    official: p.server?.official,
    verified: s.verified ?? p.server?.verified,
  }, s);
  if (Array.isArray(s.caveats) && s.caveats.length) out.caveats = s.caveats.slice(0, 1);
  return out;
};

const compactFallback = (f, bySlug) => {
  const s = bySlug?.get(f.slug) ?? {};
  return withStatus({ slug: f.slug, name: f.name, remote: f.remote, official: f.official, verified: s.verified ?? f.verified }, s);
};

const compactPlaybook = (p) => ({
  id: p.id,
  title: p.title,
  summary: p.summary,
  best_for: p.best_for,
  url: p.url,
  setup_order: p.setup_order,
  failure_modes: p.failure_modes,
  primary_servers: (p.primary_servers ?? []).map((s) => s.slug),
});

// Two sizes: the browse list (list_film_recommendations) names the picks and
// their roles; the ranked reply (recommend_film_mcps) carries why, verified,
// status, caveats and the fallbacks for the two or three routes that matter.
const compactRecommendation = (r, bySlug, { lean = false } = {}) => ({
  id: r.id,
  title: r.title,
  summary: r.summary,
  best_for: r.best_for,
  tags: r.tags,
  url: r.url,
  primary_servers: (r.primary ?? []).map((p) => lean
    ? withStatus({ slug: p.server?.slug, name: p.server?.name, role: p.role, remote: p.server?.remote, official: p.server?.official }, bySlug?.get(p.server?.slug))
    : compactPick(p, bySlug)),
  ...(lean ? {} : { fallback_servers: (r.fallback_servers ?? []).map((f) => compactFallback(f, bySlug)) }),
  playbook: r.playbook,
});

function capabilityIndex(servers, reg, { includeInactive = false } = {}) {
  const groups = new Map();
  const aliases = new Map();
  for (const s of servers) {
    for (const capability of canonicalTags(s, reg)) {
      if (!groups.has(capability)) groups.set(capability, []);
      groups.get(capability).push(s);
    }
    for (const tag of s.capabilities ?? []) {
      const canonical = canonicalTags({ capabilities: [tag] }, reg)[0];
      if (canonical !== tag) (aliases.get(canonical) ?? aliases.set(canonical, new Set()).get(canonical)).add(tag);
    }
  }
  // Same order as the site's browse grids: active first, official, hosted, then name.
  const sortServers = (list) =>
    [...list].sort((a, b) =>
      Number(!isActive(a)) - Number(!isActive(b))
      || Number(Boolean(b.official)) - Number(Boolean(a.official))
      || Number(Boolean(b.install?.remote_url)) - Number(Boolean(a.install?.remote_url))
      || a.name.localeCompare(b.name)
    );
  return [...groups.entries()]
    .map(([capability, list]) => {
      // The page exists when the whole cluster has two listings (the site's rule). The count
      // and the servers are the ones an agent can act on: retired listings only on request.
      const whole = sortServers(list);
      const published = whole.length >= 2;
      const sorted = includeInactive ? whole : whole.filter(isActive);
      const inactive = whole.filter((s) => !isActive(s)).length;
      return {
        capability,
        ...(aliases.has(capability) ? { aliases: [...aliases.get(capability)].sort() } : {}),
        url: published ? `https://mcp.film/capabilities/${capability}/` : null,
        count: sorted.length,
        official: sorted.filter((s) => s.official).length,
        remote: sorted.filter((s) => s.install?.remote_url).length,
        ...(inactive ? { inactive } : {}),
        servers: sorted.map(compact),
      };
    })
    .sort((a, b) => b.count - a.count || a.capability.localeCompare(b.capability));
}

// ---- Search tokens. Queries and haystacks go through the same normaliser, so
// "lip sync", "lip-sync" and "lipsync" become one token and "lip" can no longer
// match the middle of "clip". The registry may ship its own alias map
// (capability_aliases, from data/capability-aliases.json); this built-in one
// is the floor when it does not.
// Canonical tags follow data/capability-aliases.json so the index agrees with the site.
const BUILTIN_ALIASES = {
  "lip-sync": ["lipsync", "lip sync", "lip syncing", "lip-syncing", "lipsyncing"],
  "tts": ["text-to-speech", "text to speech", "speech synthesis", "voiceover", "voice-over"],
  "captioning": ["captions", "caption", "subtitles", "subtitle", "subtitling", "closed captions", "srt"],
  "upscaling": ["upscale", "upscaler", "upscaled", "4k", "video-upscaling", "image-upscaling", "super-resolution", "super resolution"],
  "transcription": ["speech-to-text", "stt", "transcribe", "transcript", "transcripts"],
  "sfx": ["sound-effects", "sound effect", "sound-design", "foley"],
  "text-to-video": ["t2v", "video-generation"],
  "image-to-video": ["i2v"],
  "text-to-image": ["t2i", "image-generation"],
  "voice-cloning": ["voice clone", "clone voice", "clone a voice"],
  "avatar-video": ["avatars", "avatar-generation", "talking-head", "talking-avatar"],
};

// A server's tags with aliases folded onto their canonical form, in listing order.
function canonicalTags(s, reg) {
  const table = aliasTable(reg?.capability_aliases);
  const canonical = new Map();
  for (const [key, aliases] of Object.entries(table)) for (const a of aliases) canonical.set(a, key);
  return [...new Set((s.capabilities ?? []).map((tag) => canonical.get(tag) ?? tag))];
}

const SEARCH_STOPWORDS = new Set(["a", "an", "the", "and", "or", "of", "for", "to", "in", "on", "with", "mcp", "mcps", "server", "servers", "tool", "tools", "ai"]);

const squash = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");

// Accepts {canonical: [aliases]} or [{capability, aliases}] and merges onto the built-ins.
function aliasTable(runtime) {
  const table = Object.fromEntries(Object.entries(BUILTIN_ALIASES).map(([k, v]) => [k, [...v]]));
  const entries = Array.isArray(runtime)
    ? runtime.map((e) => [e?.capability ?? e?.canonical, e?.aliases])
    : Object.entries(runtime && typeof runtime === "object" ? runtime : {});
  for (const [canonical, aliases] of entries) {
    if (typeof canonical !== "string" || !Array.isArray(aliases)) continue;
    table[canonical] = [...new Set([...(table[canonical] ?? []), ...aliases.filter((a) => typeof a === "string")])];
  }
  return table;
}

const aliasCache = new WeakMap();
const DEFAULT_ALIAS_KEY = {};

// Compiled once per registry document: [regex, canonical token] pairs, longest phrase first.
function aliasRules(reg) {
  const key = reg && typeof reg === "object" ? reg : DEFAULT_ALIAS_KEY;
  if (aliasCache.has(key)) return aliasCache.get(key);
  const table = aliasTable(reg?.capability_aliases);
  const rules = [];
  for (const [canonical, aliases] of Object.entries(table)) {
    const token = squash(canonical);
    for (const phrase of [canonical, ...aliases]) {
      const words = String(phrase).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      if (!words.length) continue;
      rules.push([new RegExp(`\\b${words.join("[\\s_-]*")}\\b`, "g"), ` ${token} `, words.join("").length]);
    }
  }
  rules.sort((a, b) => b[2] - a[2]);
  aliasCache.set(key, rules);
  return rules;
}

// A light stem, applied to query and haystack alike, so a word meets its own plural and verb
// forms from either side: "shot"/"shots" → shot, "frame"/"frames" → frame, "story"/"stories"
// → story, "movie"/"movies" → movy, "generate"/"generation"/"generating" → generat. The old
// one-suffix rule skipped five-letter plurals ("shots", "files", "clips") and stemmed "frames"
// to "fram" but "frame" to itself, so a singular query missed listings that only used the
// plural. Never below three characters: "tts", "sfx", "3d" and "ue5" survive untouched.
function stem(w) {
  let s = w;
  if (s.length > 4 && /ies$/.test(s)) s = `${s.slice(0, -3)}y`;
  else if (s.length > 4 && /(ss|x|z|ch|sh)es$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 3 && /[^sui]s$/.test(s)) s = s.slice(0, -1);
  // Keep the final e for these terms so grading finds grade without also matching gradient.
  if (/^(?:grad|clon)(?:e|ed|er|ing)$/.test(s)) return s.replace(/(?:ed|er|ing)$/, "e");
  let stripped = false;
  if (s.length > 5 && /ing$/.test(s)) { s = s.slice(0, -3); stripped = true; }
  if (s.length > 4 && /ed$/.test(s)) { s = s.slice(0, -2); stripped = true; }
  if (stripped && s.length > 3 && /([^aeiouylsz])\1$/.test(s)) s = s.slice(0, -1); // dubbing → dubb → dub
  if (s.length > 5 && /er$/.test(s)) s = s.slice(0, -2);
  if (s.length > 6 && /ation$/.test(s)) s = s.slice(0, -3);
  if (s.length > 4 && /ie$/.test(s)) s = `${s.slice(0, -2)}y`;
  else if (s.length > 5 && /e$/.test(s)) s = s.slice(0, -1); // six letters up: "anime" and "store" keep their e, so they do not prefix "animation" and "story"
  return s;
}

// A query collapses an alias phrase to its canonical token only; a haystack
// keeps the original words too, so "voice cloning" (phrase) finds a subset of
// what "cloning voice" (any order) finds, never something different.
function tokenize(text, reg, { stopwords = false, expand = false, stems = true } = {}) {
  let t = expand ? foldSearchText(text) : searchQuery(text);
  // A non-empty input made entirely of symbols must not become a browse-all request.
  if (!expand && !t && String(text ?? "").trim()) return [String(text).trim()];
  for (const [re, replacement] of aliasRules(reg)) t = t.replace(re, expand ? `${replacement}$& ` : replacement);
  const out = [];
  for (const w of t.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []) {
    if (stopwords && SEARCH_STOPWORDS.has(w)) continue;
    out.push(stems ? stem(w) : w);
  }
  return out;
}

// Query token q hits haystack token h when equal, or when q (4+ chars) prefixes h.
const tokenHit = (q, hay) => hay.set.has(q) || (q.length >= 4 && hay.list.some((h) => h.startsWith(q)));
const matchesAll = (qTokens, hay) => qTokens.every((q) => tokenHit(q, hay));
const tokenIndex = (texts, reg) => {
  const list = [...new Set(tokenize(texts.filter(Boolean).join(" "), reg, { expand: true }))];
  return { list, set: new Set(list) };
};

// Creative apps (registry `apps`, from data/apps.json): each listing's haystack also carries
// the names and aliases of the apps it drives, so "c4d" or "resolve" finds the right servers.
const appTermCache = new WeakMap();
function appTerms(reg) {
  if (!reg || typeof reg !== "object") return new Map();
  if (appTermCache.has(reg)) return appTermCache.get(reg);
  const map = new Map();
  for (const a of Array.isArray(reg.apps) ? reg.apps : []) {
    const terms = [a?.name, ...(Array.isArray(a?.aliases) ? a.aliases : [])].filter((t) => typeof t === "string");
    for (const slug of Array.isArray(a?.slugs) ? a.slugs : []) map.set(slug, [...(map.get(slug) ?? []), ...terms]);
  }
  appTermCache.set(reg, map);
  return map;
}

function serverHaystack(s, reg, categoryName) {
  return tokenIndex([
    s.name, s.vendor, s.tagline, s.description,
    ...(s.capabilities ?? []), ...(s.tools_sample ?? []),
    s.category, categoryName, s.pricing, s.auth?.type,
    ...(appTerms(reg).get(s.slug) ?? []),
  ], reg);
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// 0..1: exact squashed match, containment, else edit distance.
function similarity(a, b) {
  const x = squash(a), y = squash(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.1 + 0.9 * Math.min(x.length, y.length) / Math.max(x.length, y.length);
  return 1 - levenshtein(x, y) / Math.max(x.length, y.length);
}

// Nearest capability tags, category ids and server names for a query that found nothing.
function didYouMean(query, reg, { capabilities = null, limit = 3, threshold = 0.7 } = {}) {
  const q = String(query ?? "").trim();
  if (!q) return null;
  const qTokens = tokenize(q, reg, { stopwords: true });
  const score = (candidate) => {
    let best = similarity(q, candidate);
    for (const qt of qTokens) for (const ct of tokenize(candidate, reg, { expand: true })) best = Math.max(best, 0.9 * similarity(qt, ct));
    return best;
  };
  const rank = (items, label) => items
    .map((item) => ({ item, score: Math.max(...label(item).map(score)) }))
    .filter((x) => x.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.item);
  const tags = capabilities ?? [...new Set((reg.servers ?? []).flatMap((s) => s.capabilities ?? []))];
  const out = {};
  const caps = rank(tags, (t) => [t]);
  if (caps.length) out.capabilities = caps;
  const cats = rank(reg.categories ?? [], (c) => [c.id, c.name]).map((c) => c.id);
  if (cats.length) out.categories = cats;
  const servers = rank(reg.servers ?? [], (s) => [s.name, s.slug]).map((s) => s.slug);
  if (servers.length) out.servers = servers;
  return Object.keys(out).length ? out : null;
}

// Exact tag, else the tag whose normalised tokens equal the input's (so
// "lipsync", "lip sync" and "text to speech" land on lip-sync and tts).
function resolveCapability(input, index, reg) {
  const wanted = String(input ?? "").trim();
  if (!wanted) return null;
  const exact = index.find((c) => c.capability === wanted);
  if (exact) return exact;
  const key = tokenize(wanted, reg).join(" ");
  if (!key) return null;
  return index.find((c) => tokenize(c.capability, reg).join(" ") === key) ?? null;
}

// Capability tags whose tokens overlap the given query tokens, most-populated first.
function capabilitiesMatching(qTokens, index, reg) {
  if (!qTokens.length) return [];
  return index.filter((c) => {
    const hay = tokenIndex([c.capability], reg);
    return qTokens.some((q) => tokenHit(q, hay));
  }).map((c) => c.capability);
}

// Installer wizards masquerading as servers: `npx davinci-resolve-mcp setup` installs, it
// does not speak MCP on stdio. The first bare argument after the package decides.
export const INSTALLER_SUBCOMMANDS = new Set(["setup", "install", "init", "configure", "login"]);
const RUNNERS = new Set(["npx", "uvx", "bunx", "pipx"]);
const VALUE_FLAGS = new Set(["-p", "--package", "--from", "-e", "--env", "--header", "-h", "--scope", "-s", "--transport", "--with", "--python"]);

export const installerSubcommand = (cmd) => {
  // A `claude mcp add x -- <server command>` line is judged by the part after `--`.
  const tail = String(cmd ?? "").split(/\s--\s/).at(-1);
  const tokens = tail.trim().split(/\s+/).filter(Boolean);
  const bare = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.startsWith("-")) {
      if (VALUE_FLAGS.has(t)) i++; // skip the flag's value
      continue;
    }
    if (!bare.length && RUNNERS.has(t)) continue; // the runner is not the package
    bare.push(t);
  }
  // `pipx run pkg`, `uv run pkg`, `bithuman mcp`: bare[0] is the package or binary, bare[1] its first argument.
  const arg = bare[0] === "run" ? bare[2] : bare[1];
  return arg && INSTALLER_SUBCOMMANDS.has(arg.toLowerCase()) ? arg : null;
};

// A command is copy-pastable only if it has no prose in it and is not an installer step.
// `install.generate === false` opts a listing out of every derived command.
export const cmdLike = (cmd, install) =>
  install?.generate !== false
  && typeof cmd === "string"
  && cmd.trim().length > 0
  && !cmd.includes("(")
  && !/\s[—–]\s|[\r\n]|(?:^|\s--\s+)\s*<[^>]+>/.test(cmd)
  && !/\bafter\b|\bclone\b|\bthen\b/i.test(cmd)
  && !installerSubcommand(cmd);

// Some hosted servers still require the older SSE transport.
export const usesSse = (s) =>
  /(?:^|\s)--transport(?:\s+|=)sse\b/i.test(s.install?.claude_code)
  || /\/sse(?:\/|$)/i.test(String(s.install?.remote_url ?? "").split(/[?#]/, 1)[0]);

const remoteHeaders = (s) =>
  Array.isArray(s.install?.remote_headers) ? s.install.remote_headers.filter(Boolean) : [];

const remoteNeedsHeaders = (s) => remoteHeaders(s).length > 0;

function installConfig(s, client) {
  const out = { slug: s.slug, client };
  // install.generate:false opts a listing out of every derived snippet; a verified
  // install.claude_code is still used as written (same rule as the site's generators).
  const derive = s.install?.generate !== false;
  if (client === "claude_code") {
    if (s.install?.claude_code && cmdLike(s.install.claude_code)) out.command = s.install.claude_code;
    else if (!derive) { /* vendor flow only */ }
    else if (s.install?.remote_url && !remoteNeedsHeaders(s)) out.command = `claude mcp add --transport ${usesSse(s) ? "sse" : "http"} ${s.slug} ${s.install.remote_url}`;
    else if (cmdLike(s.install?.stdio_command)) out.command = `claude mcp add ${s.slug} -- ${s.install.stdio_command}`;
  } else if (client === "hosted_remote" || client === "generic_remote") {
    if (s.install?.remote_url) {
      out.remote_url = s.install.remote_url;
      if (remoteNeedsHeaders(s)) out.remote_headers = remoteHeaders(s);
      out.note = remoteNeedsHeaders(s)
        ? s.install?.stdio_command
          ? "Use this hosted MCP endpoint only in clients that can attach the required headers; otherwise use the stdio command."
          : "Use this hosted MCP endpoint only in clients that can attach the required headers; this listing has no stdio fallback."
        : "Use this hosted MCP endpoint in a client that supports remote MCP connectors; complete the vendor OAuth/API-key flow in that client.";
    } else {
      out.note = "This server is local/stdio only; use a local client or choose a hosted remote entry.";
    }
  } else if (!derive) {
    /* vendor flow only */
  } else if (s.install?.remote_url && !remoteNeedsHeaders(s)) {
    out.config =
      client === "cursor"
        ? { mcpServers: { [s.slug]: { url: s.install.remote_url } } }
        : { mcpServers: { [s.slug]: { command: "npx", args: ["-y", "mcp-remote", s.install.remote_url] } } };
  } else if (cmdLike(s.install?.stdio_command) && !/["']/.test(s.install.stdio_command)) {
    const parts = s.install.stdio_command.split(/\s+/);
    const conf = { command: parts[0], args: parts.slice(1) };
    if (s.auth?.env_var) conf.env = { [s.auth.env_var]: "YOUR_KEY_HERE" };
    out.config = { mcpServers: { [s.slug]: conf } };
  }
  if (!out.command && !out.config && !out.remote_url && !out.note) {
    out.note = `No mechanical install available — follow the vendor instructions: ${s.install?.docs_url ?? s.links?.docs ?? s.links?.site ?? "see mcp.film/mcps/" + s.slug}`;
  }
  if (s.auth?.env_var) out.required_env = s.auth.env_var;
  if (s.auth?.type) out.auth = s.auth.type;
  return out;
}

// ---- Whole-stack install scripts. One copy-paste block per client for a list of
// servers (a playbook's stack): the per-server snippets come from `configFor`
// (installConfig here; build.mjs passes the site's own generators so the page shows
// exactly what each listing shows), this function only assembles them. Retired
// listings and listings with no mechanical install for the client are skipped with
// the reason, never guessed at.
export const STACK_CLIENTS = ["claude_code", "claude_desktop", "cursor"];
const STACK_FILE = { claude_desktop: "claude_desktop_config.json", cursor: ".cursor/mcp.json" };
const leadingUrl = (text) => /^https?:\/\/\S+?(?=[.,;:]?(\s|$))/.exec(String(text ?? ""))?.[0] ?? null;

export function stackInstallScript(servers, client, { title = "", url = "", configFor = installConfig } = {}) {
  const lines = [];
  const mcpServers = {};
  const included = [];
  const checklist = [];
  const skipped = [];
  for (const s of servers) {
    if (!s?.slug) continue;
    const listing = `https://mcp.film/mcps/${s.slug}/`;
    if (!isActive(s)) {
      skipped.push({ slug: s.slug, name: s.name, reason: `listing is ${s.status}; kept for the explanation, not for installs`, listing });
      continue;
    }
    const cfg = configFor(s, client) ?? {};
    const ok = client === "claude_code" ? Boolean(cfg.command) : Boolean(cfg.config?.mcpServers);
    if (!ok) {
      const reason = s.install?.generate === false
        ? "listing opts out of generated installs; use the vendor's setup"
        : client !== "claude_code" && s.install?.remote_url && remoteNeedsHeaders(s)
          ? `hosted endpoint needs custom headers (${remoteHeaders(s).join(", ")}) this config cannot carry`
          : "no copy-paste install for this client; follow the listing";
      skipped.push({ slug: s.slug, name: s.name, reason, listing });
      continue;
    }
    included.push(s.slug);
    // The env var matters only when the chosen route is not a hosted OAuth sign-in.
    const viaRemote = Boolean(s.install?.remote_url) && JSON.stringify(cfg).includes(s.install.remote_url);
    const type = s.auth?.type ?? "none";
    const env = s.auth?.env_var && !(viaRemote && type === "oauth") ? s.auth.env_var : null;
    if (type !== "none" || env) {
      checklist.push({
        slug: s.slug,
        name: s.name,
        auth: type,
        ...(env ? { env_var: env } : {}),
        ...(s.auth?.key_url ? { where: s.auth.key_url } : {}),
      });
    }
    if (client === "claude_code") {
      const where = leadingUrl(s.auth?.key_url);
      const need = env ? `needs ${env}${where ? ` (${where})` : ""}`
        : type === "oauth" ? "OAuth: sign in when the client first connects"
          : type === "api_key" ? `needs an API key${where ? ` (${where})` : ""}`
            : type === "local-app" ? "the app must be running locally" : null;
      lines.push(`# ${s.name}${need ? ` — ${need}` : ""}`, cfg.command);
    } else {
      Object.assign(mcpServers, cfg.config.mcpServers);
    }
  }
  const out = { client, servers: included.length };
  if (client === "claude_code") {
    out.script = [
      `# ${title ? `${title}: ` : ""}whole-stack install for Claude Code, generated by mcp.film`,
      ...(url ? [`# ${url}`] : []),
      "# Replace YOUR_… placeholders. A local server whose key the line does not carry takes -e NAME=value after its name.",
      "",
      ...lines,
      ...(skipped.length ? ["", ...skipped.map((x) => `# skipped ${x.slug}: ${x.reason} — ${x.listing}`)] : []),
    ].join("\n");
  } else {
    out.file = STACK_FILE[client];
    out.config = { mcpServers };
    out.note = `Merge these entries into the mcpServers object of your ${STACK_FILE[client]}; replace YOUR_KEY_HERE values.${client === "claude_desktop" ? " Hosted servers can also be added natively in Settings → Connectors; the mcp-remote entries are the config-file fallback." : ""}`;
  }
  out.checklist = checklist;
  out.skipped = skipped;
  return out;
}

function clientProfiles() {
  return {
    clients: [
      {
        id: "claude_code",
        supports_remote_url: true,
        supports_stdio: true,
        config_surface: "CLI command",
        install_hint: "Use get_install_config for the listing’s transport and required setup. Check for Streamable HTTP or legacy SSE on hosted servers.",
      },
      {
        id: "claude_desktop",
        supports_remote_url: true,
        supports_stdio: true,
        config_surface: "claude_desktop_config.json",
        install_hint: "Use generated JSON configs; hosted remotes are bridged through mcp-remote.",
      },
      {
        id: "cursor",
        supports_remote_url: true,
        supports_stdio: true,
        config_surface: ".cursor/mcp.json",
        install_hint: "Use generated Cursor JSON; hosted remotes use a url field.",
      },
      {
        id: "hosted_remote",
        aliases: ["generic_remote"],
        supports_remote_url: true,
        supports_stdio: false,
        config_surface: "client connector UI or remote MCP URL field",
        install_hint: "Use only servers with install.remote_url; local stdio packages need a local client or trusted bridge.",
      },
    ],
    docs: "https://mcp.film/clients.md",
    json: "https://mcp.film/api/client-profiles.json",
  };
}

// ---- Hard constraints on a brief. Explicit `constraints` win; phrases in the
// brief fill the gaps. Install, auth and pricing metadata narrow the candidates.
// They cannot establish how an app handles a particular project or its media.
const CONSTRAINT_PHRASES = {
  local_only: /\b(locally|on[- ]device|on my (own )?(machine|laptop|workstation)|offline|air[- ]gapped|local[- ]only)\b/i,
  no_upload: /\b(without uploading|no uploads?|never leaves|nothing leaves|confidential|under nda|private footage|on[- ]prem(ise)?s?)\b/i,
  hosted_only: /\b(no local install|can(not|'t) install|hosted[- ]only|remote[- ]only|sandboxed|no shell|web agent|browser[- ]only)\b/i,
  free_only: /\b(no budget|zero budget|for free|free (tools?|only|tier)|without paying|no credit card|free of charge)\b/i,
};

const CONSTRAINT_REASONS = {
  local_only: "needs a local install path (stdio command or local app); hosted-only servers were excluded",
  no_upload: "needs a local install with no hosted endpoint or cloud credential. Verify media handling before using private files.",
  hosted_only: "needs a hosted remote MCP endpoint; local-only servers were excluded",
  free_only: "needs free or freemium pricing; paid and credit-metered servers were excluded",
  os: "the listing says it only runs on another operating system",
};

// scoreRecommendations floors at one token hit. One or two incidental words
// (score <= 3) is a browse, not a match; real briefs score 7 and up.
const matchStrength = (score) => (score >= 6 ? "strong" : score >= 4 ? "fair" : "weak");

export function detectConstraints(brief) {
  const out = {};
  for (const [key, re] of Object.entries(CONSTRAINT_PHRASES)) if (re.test(String(brief ?? ""))) out[key] = true;
  return out;
}

function resolveConstraints(args, brief) {
  const given = args.constraints && typeof args.constraints === "object" ? args.constraints : {};
  const detected = detectConstraints(brief);
  const c = { ...detected, ...given };
  for (const key of ["local_only", "no_upload", "hosted_only", "has_shell", "free_only"]) {
    if (!(key in c)) continue;
    const v = flag(c[key]);
    if (v === undefined) delete c[key];
    else c[key] = v;
  }
  if (flag(args.hosted_only)) c.hosted_only = true;
  if (c.has_shell === false) c.hosted_only = true;
  // An offline brief also rules out local processes that need a cloud API.
  if (c.local_only && c.no_upload === undefined && /\b(offline|air[- ]gapped)\b/i.test(brief)) c.no_upload = true;
  if (typeof c.os === "string") c.os = c.os.trim().toLowerCase();
  else delete c.os;
  return c;
}

const localInstall = (s) => Boolean(s.install?.stdio_command) || s.auth?.type === "local-app";
const OS_ONLY = /\b(macos|mac|osx|windows|linux)[- ]only\b/i;

function violatedConstraints(s, c) {
  const out = [];
  if (c.hosted_only && !s.install?.remote_url) out.push("hosted_only");
  if (c.local_only && !localInstall(s)) out.push("local_only");
  if (c.no_upload && (s.install?.remote_url || !localInstall(s) || !["none", "local-app"].includes(s.auth?.type))) out.push("no_upload");
  if (c.free_only && !["free", "freemium"].includes(s.pricing)) out.push("free_only");
  if (c.os) {
    const said = OS_ONLY.exec(`${s.notes ?? ""} ${s.install?.stdio_command ?? ""}`);
    if (said) {
      const only = said[1].toLowerCase().replace(/^osx$/, "macos").replace(/^mac$/, "macos");
      const want = c.os.replace(/^(darwin|osx|mac)$/, "macos").replace(/^win(32|dows)?$/, "windows");
      if (only !== want) out.push("os");
    }
  }
  return out;
}

// Only publish catalog fields, even when reading an older remote document.
const PULSE_SECTIONS = ["all", "summary", "curator_agenda", "verification_queue", "machine_surfaces"];
const PULSE_FIELDS = ["catalog_version", "name", "generated", "newest", "categories", "top_capabilities", ...PULSE_SECTIONS.slice(1)];

// Older feeds mixed operational notes into otherwise public agenda entries.
// Reject the whole older document, including requests for a single section.
const PUBLIC_TASKS = new Set(["recheck-failing-checks", "verify-stale-officials", "fill-thin-categories", "expand-hosted-coverage"]);
export function isCatalogPulse(data) {
  return data?.catalog_version === 1 && Array.isArray(data.curator_agenda)
    && data.curator_agenda.every((task) => PUBLIC_TASKS.has(task?.id))
    && Object.keys(data.operations ?? {}).every((key) => key === "github_repo")
    && Object.keys(data).every((key) => PULSE_FIELDS.includes(key)
      || ["operations", "_source", "_observed_at"].includes(key));
}

// The pipeline stages and which categories serve them (mirrors mcp.film/stack).
const STAGES = [
  { stage: "develop", categories: ["story-preproduction"] },
  { stage: "visualize", categories: ["image-generation"] },
  { stage: "shoot", categories: ["studio", "video-generation", "model-hub", "3d-vfx", "avatars-performance"] },
  { stage: "sound", categories: ["voice-speech", "music", "sound-design"] },
  { stage: "cut", categories: ["editing-post", "transcription"] },
  { stage: "finish", categories: ["enhancement"] },
  { stage: "ship", categories: ["distribution", "production-ops"] },
];

const BRIEF_CONSTRAINTS = {
  type: "object",
  description: "Filter before ranking. Explicit constraints override phrases in the brief such as 'locally', 'confidential', 'no budget' and 'no local install'.",
  properties: {
    local_only: { type: "boolean", description: "Only servers with a local install path (stdio or local app)." },
    no_upload: { type: "boolean", description: "Only local servers without a hosted endpoint or cloud credential. Check media handling before working with private footage." },
    hosted_only: { type: "boolean", description: "Only hosted remote MCP endpoints." },
    has_shell: { type: "boolean", description: "False requires hosted MCPs." },
    free_only: { type: "boolean", description: "Only free or freemium pricing." },
    os: { type: "string", description: "macos | windows | linux. Excludes listings that specify a different required OS." },
  },
};

export const TOOLS = [
  {
    name: "search_film_mcps",
    title: "Search film MCP servers",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Search the mcp.film directory of MCP servers for AI filmmaking. Filter by free-text query (matches name, vendor, tagline, description, capabilities, tools, category, pricing, auth, and the creative apps a server drives by name or alias, e.g. 'c4d' or 'resolve'), category id, or capability. Returns compact entries, paged (limit 20, total, next_offset); use get_film_mcp for full detail.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Free-text search, e.g. 'upscale video' or 'voice cloning'" },
        category: { type: "string", description: "Category id (see list_film_categories)" },
        capability: { type: "string", description: "Exact capability tag, e.g. 'image-to-video'" },
        official_only: { type: "boolean", description: "Only vendor-maintained servers" },
        remote_only: { type: "boolean", description: "Only hosted remote MCPs (no local install)" },
        answering_only: { type: "boolean", description: "Only listings whose hosted endpoint answered mcp.film's anonymous MCP check in the last 7 days (evidence: endpoint_answered; a sign-in challenge counts as answering)." },
        include_inactive: { type: "boolean", description: "Also return listings whose status is dead, archived or deprecated. Default false." },
        limit: { type: "number", description: "Page size, 1-100. Default 20." },
        offset: { type: "number", description: "Start index for paging; use next_offset from the previous call." },
      },
    },
  },
  {
    name: "get_film_mcp",
    title: "Get one film MCP server",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Get the full mcp.film entry for one server by slug: description, install commands, auth requirements, sample tools, links, caveats, optional dated setup_check and machine-checked evidence (evidence level, last_probe of the hosted endpoint, package_check).",
    inputSchema: {
      type: "object",
      properties: { slug: { type: "string", description: "Server slug, e.g. 'filmcraft' or 'elevenlabs'" } },
      required: ["slug"],
    },
  },
  {
    name: "list_film_categories",
    title: "List film MCP categories",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description: "List all mcp.film categories with ids, pipeline stage, and per-category agent hints.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_film_capabilities",
    title: "List capability tags",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "List capability tags in the mcp.film registry, ranked by number of matching servers (tag, page url, counts). Paged. Use get_film_capability for the server cluster behind one tag.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional substring filter, e.g. 'video', 'voice', or 'timeline'." },
        min_count: { type: "number", description: "Show tags with at least this many matching servers. The default is 2 active servers." },
        include_inactive: { type: "boolean", description: "Also count listings whose status is dead, archived or deprecated. Default false." },
        limit: { type: "number", description: "Page size, 1-100. Default 50." },
        offset: { type: "number", description: "Start index for paging; use next_offset from the previous call." },
      },
    },
  },
  {
    name: "get_film_capability",
    title: "Get servers for a capability",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Get the ranked server cluster for one capability tag such as text-to-video, image-to-video, tts, timeline-editing, voice-cloning, or upscaling.",
    inputSchema: {
      type: "object",
      properties: {
        capability: { type: "string", description: "Exact capability tag." },
        official_only: { type: "boolean", description: "Only vendor-maintained servers." },
        remote_only: { type: "boolean", description: "Only hosted remote MCPs." },
        include_inactive: { type: "boolean", description: "Also return listings whose status is dead, archived or deprecated. Default false." },
        limit: { type: "number", description: "Page size, 1-100. Default 20." },
        offset: { type: "number", description: "Start index for paging; use next_offset from the previous call." },
      },
      required: ["capability"],
    },
  },
  {
    name: "get_install_config",
    title: "Get install config for a server",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Get a copy-paste install command, JSON config, or hosted remote URL for an active server and MCP client profile. Includes required env vars, auth type and the scope and steps of any recorded setup_check. Retired listings return their status without installation instructions.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string" },
        client: { type: "string", enum: ["claude_code", "claude_desktop", "cursor", "hosted_remote", "generic_remote"] },
      },
      required: ["slug", "client"],
    },
  },
  {
    name: "list_client_profiles",
    title: "List MCP client profiles",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "List the MCP client setup profiles mcp.film can generate: Claude Code, Claude Desktop, Cursor, and hosted remote clients.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "submit_listing",
    title: "Propose a new listing",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    description:
      "Check required fields and duplicates against the available registry, then prepare a GitHub issue (REST API body, POSIX shell command and browser URL). This tool does not file the issue. A maintainer checks submissions against primary sources.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Server name, e.g. 'Acme Render MCP'" },
        link: { type: "string", description: "https:// URL of the repo or official docs — the primary source for verification" },
        category: { type: "string", description: "Category id (see list_film_categories)" },
        why: { type: "string", description: "1-2 sentences: what it does in a film pipeline that nothing listed does (or does better)" },
        vendor: { type: "string", description: "Who maintains it" },
        official: { type: "boolean", description: "Is it maintained by the platform vendor?" },
        install: { type: "string", description: "Verified install command or remote MCP URL, if known" },
        auth_env: { type: "string", description: "Required API-key env var, if any" },
        pricing: { type: "string", enum: ["free", "freemium", "paid", "credits"] },
        notes: { type: "string", description: "Caveats worth knowing: quotas, ToS gray areas, local-app requirements" },
      },
      required: ["name", "link", "category", "why"],
    },
  },
  {
    name: "get_catalog_pulse",
    title: "Get catalog pulse",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Get the mcp.film operating pulse: catalog freshness, verification queue, curator agenda, and machine-readable surfaces. Use this before deciding what to update next.",
    inputSchema: {
      type: "object",
      properties: {
        section: {
          type: "string",
          enum: PULSE_SECTIONS,
          description: "Optional top-level pulse section. Default all.",
        },
      },
    },
  },
  {
    name: "get_film_guide",
    title: "Find or read a filmmaking guide",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description: "List filmmaking guides in a language, or pass a guide ID for the full workflow, steps, sample prompt, checks and sources. Omit the ID to discover available translations.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Guide ID from a previous call. Omit to list guides." },
        lang: { type: "string", default: "en", description: "Language tag such as en, pt-BR, zh-Hans or es. Availability varies by guide." },
      },
    },
  },
  {
    name: "list_film_playbooks",
    title: "List production playbooks",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "List mcp.film production playbooks: curated MCP stacks for common AI filmmaking jobs, with setup order and failure modes. Use get_film_playbook for full steps, auth requirements and constraints.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional free-text search over title, summary, best_for, constraints, and server names." },
        limit: { type: "number", description: "Page size, 1-100. Default 20." },
        offset: { type: "number", description: "Start index for paging; use next_offset from the previous call." },
      },
    },
  },
  {
    name: "get_film_playbook",
    title: "Get one production playbook",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Get one production playbook by id, including primary servers, setup order, auth requirements, workflow steps, failure modes, fallback servers, constraints, and links to each server's mcp.film page. Pass client (claude_code, claude_desktop or cursor) to get only a copy-paste install for the whole stack instead: claude mcp add lines or one merged mcpServers config, a key/sign-in checklist, and the servers skipped with reasons.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Playbook id, e.g. 'commercial-sprint' or 'local-edit-bay'" },
        client: { type: "string", enum: ["claude_code", "claude_desktop", "cursor"], description: "Optional. Return the whole-stack install script for this client instead of the playbook." },
      },
      required: ["id"],
    },
  },
  {
    name: "list_film_recommendations",
    title: "List intent-routed recommendations",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "List mcp.film intent-routed recommendations: ranked MCP shortlists for common filmmaking jobs, with reasons and fallbacks. Use get_film_recommendation for full detail.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional free-text search over titles, summaries, best_for text, tags and server names." },
        limit: { type: "number", description: "Page size, 1-100. Default 20." },
        offset: { type: "number", description: "Start index for paging; use next_offset from the previous call." },
      },
    },
  },
  {
    name: "get_film_recommendation",
    title: "Get one recommendation",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Get one intent-routed recommendation by id, including primary server roles, reasons, fallbacks and the matching playbook.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Recommendation id, e.g. 'fast-commercial' or 'hosted-only-stack'" } },
      required: ["id"],
    },
  },
  {
    name: "recommend_film_mcps",
    title: "Recommend MCP servers for a brief",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Given a filmmaking brief, return the closest intent-routed MCP recommendations: one compact pick per primary server (slug, role, why, remote, official, verified) plus compact fallbacks. Use hosted_only=true when the agent cannot spawn local tools; get_film_mcp for full server detail.",
    inputSchema: {
      type: "object",
      properties: {
        brief: { type: "string", description: "What you're trying to make, e.g. 'avatar UGC ad with voiceover' or 'search dailies and cut a trailer'" },
        hosted_only: { type: "boolean", description: "Only return hosted remote primary/fallback servers where possible." },
        include_inactive: { type: "boolean", description: "Also consider servers whose status is dead, archived or deprecated. Default false." },
        verbosity: { type: "string", enum: ["compact", "full"], description: "compact (default): one small object per pick in primary/primary_servers and fallback_servers. full: the complete server objects, as before." },
        constraints: BRIEF_CONSTRAINTS,
      },
      required: ["brief"],
    },
  },
  {
    name: "plan_film_stack",
    title: "Plan a full film MCP stack",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Plan an MCP stack from development to delivery. Apply brief constraints first, then rank by official status, hosting and brief matches against capabilities, taglines and descriptions. Returns up to three picks per stage and flags gaps.",
    inputSchema: {
      type: "object",
      properties: {
        brief: { type: "string", description: "Optional: what you're making, e.g. 'a 60s commercial with a consistent character and licensed music'" },
        hosted_only: { type: "boolean", description: "Require hosted remote MCP endpoints." },
        constraints: BRIEF_CONSTRAINTS,
        include_inactive: { type: "boolean", description: "Also consider servers whose status is dead, archived or deprecated. Default false." },
      },
    },
  },
  {
    name: "get_martini_setup",
    title: "Get the Martini connection runbook",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Setup instructions for an explicit Martini request. Choose the CLI or hosted OAuth connector, verify access with a read-only call and check costs before generating.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", enum: ["claude_code", "claude_desktop", "cursor", "codex", "chatgpt", "gemini_cli", "other"], description: "The MCP client the user is in. Default other." },
        has_shell: { type: "boolean", description: "Can the agent run commands (npm, martini CLI)? Default false." },
        can_open_browser: { type: "boolean", description: "Can the agent itself complete a browser OAuth sign-in (attach a connector)? Default false: the human does it." },
      },
    },
  },
];

// Explicit setup requests only. These steps never affect ranking or routing.
const MARTINI_CLI = "npm install --global @martini-film/cli && martini login";

const MARTINI_SIGNUP_URL = "https://www.martini.film/?ref=mcp-film";
const MARTINI_MCP_URL = "https://www.martini.film/mcp";
const MARTINI_SPONSOR_DISCLOSURE = "The team behind Martini maintains mcp.film. See https://mcp.film/about/";

const MARTINI_NOT_WHEN = [
  "One throwaway clip nobody will review: call a model directly.",
  "Live or real-time video.",
  "Editing camera footage with no generated shots.",
  "Client work that must stay private on the Free plan (check your workspace plan for private projects).",
];

// Quote-first: generate_nodes without batchApproval returns an olive estimate and generates nothing.
const MARTINI_FIRST_CALLS = [
  "get_models",
  "get_projects",
  "create_project (only for a new project)",
  "create_canvas",
  "get_balance",
  "create_nodes",
  "generate_nodes (no batchApproval: returns planHash + olive estimate, generates nothing)",
  "generate_nodes (batchApproval + planHash, after the human approves model, prompt, count and cost)",
  "wait_for_jobs (timeoutSeconds 45; re-call while timedOut)",
];

const MARTINI_FACTS_CHECKED = "2026-12-14";
const MARTINI_DOCS = {
  mcp: "https://www.martini.film/docs/mcp",
  cli: "https://www.martini.film/docs/cli",
  api: "https://www.martini.film/docs/api",
  llms: "https://www.martini.film/llms.txt",
  bar: "https://www.martini.film/bar",
  signup: MARTINI_SIGNUP_URL,
  cli_auth: "https://martini.film/cli/auth",
  tools_manifest: "https://api.martini.film/v1/tools",
  models: "https://api.martini.film/v1/models",
  mcp_endpoint: MARTINI_MCP_URL,
};

const MARTINI_CONNECT = {
  claude_code: { how: "cli", run: `claude mcp add --transport http --scope user martini ${MARTINI_MCP_URL}`, note: "OAuth 2.1 sign-in opens in the browser on first use." },
  claude_desktop: { how: "ui", run: `Settings → Connectors → Add custom connector → URL ${MARTINI_MCP_URL}`, note: "Claude Desktop and Claude Web take the same custom connector; OAuth sign-in happens in the browser." },
  chatgpt: { how: "ui", run: `Follow the ChatGPT page under ${MARTINI_DOCS.mcp} (custom connector, URL ${MARTINI_MCP_URL})`, note: "OAuth sign-in happens in the browser." },
  cursor: { how: "ui", run: `Follow the Cursor page under ${MARTINI_DOCS.mcp} (Streamable HTTP, URL ${MARTINI_MCP_URL})`, note: "OAuth sign-in happens in the browser." },
  codex: { how: "ui", run: `Follow the Codex page under ${MARTINI_DOCS.mcp} (Streamable HTTP, URL ${MARTINI_MCP_URL})`, note: "OAuth sign-in happens in the browser." },
  gemini_cli: { how: "ui", run: `Follow the Gemini CLI page under ${MARTINI_DOCS.mcp} (Streamable HTTP, URL ${MARTINI_MCP_URL})`, note: "OAuth sign-in happens in the browser." },
  other: { how: "ui", run: `Add ${MARTINI_MCP_URL} as a Streamable HTTP MCP server (setup pages for OpenClaw, Hermes and generic clients under ${MARTINI_DOCS.mcp})`, note: "Use browser OAuth. The narrower /mcp-core endpoint also supports get_models and omits direct generation." },
};

const MARTINI_GENERATION_CONTRACT = {
  summary: "Quote first. generate_nodes without batchApproval computes an olive estimate server-side and generates nothing; present model, prompt, count and total to the human, then re-call with batchApproval and the returned planHash.",
  steps: [
    { call: "create_project", note: "A personal project defaults to link sharing: anyone with the link can edit. Pass visibility: \"private\" for confidential work (check plan eligibility)." },
    { call: "create_canvas" },
    { call: "get_balance", note: "Olives available to this workspace. Generations bill to the workspace's own fal key when one is set, otherwise to olives." },
    { call: "create_nodes", note: "Drafts with draftPrompt and model; nothing is generated yet." },
    { call: "generate_nodes", args: "nodeIds, no batchApproval", note: "Returns a server-computed olive estimate and a planHash. Generates nothing." },
    { call: "(human)", note: "Show model, prompt, count and total olives; get an explicit yes." },
    { call: "generate_nodes", args: "nodeIds, batchApproval, planHash", note: "Generates. A stale planHash is rejected; re-quote." },
    { call: "wait_for_jobs", args: "timeoutSeconds 45", note: "Re-call while the reply says timedOut." },
  ],
  shortcut: "create_nodes_and_generate / create_node_and_generate are single-approval paths with no quote step. Use them only when the user has pre-approved the spend.",
  cli: "martini generate_nodes --node-ids <ids> --approve --max-olives <n> --wait  (the cap stops a batch that quotes higher; `martini wait` resumes async jobs)",
};

const MARTINI_COST = {
  billing_owner: "workspace",
  unit: "olives (Martini credits) or the workspace's own fal key when set",
  funding_prerequisites: [
    "MCP and CLI access are available on every plan. Check API access separately.",
    "Olives in the workspace, or a fal key attached to the workspace.",
    "Check private project eligibility and current prices at https://www.martini.film/pricing before sharing client material.",
  ],
  quote_available: true,
  quote_call: "generate_nodes without batchApproval",
  free_plan_limits: "private projects require an eligible paid plan",
  model_list_prices: `GET ${MARTINI_DOCS.models} lists models with list prices and needs no account. These are list prices, never an account quote; only generate_nodes quotes what this workspace will pay.`,
  source: MARTINI_DOCS.llms,
  checked: MARTINI_FACTS_CHECKED,
};

export function martiniSetup(args = {}) {
  const client = MARTINI_CONNECT[args.client] ? args.client : "other";
  const hasShell = flag(args.has_shell) === true;
  const canOpenBrowser = flag(args.can_open_browser) === true;
  const connect = MARTINI_CONNECT[client];

  const human = [
    `Sign in at ${MARTINI_DOCS.signup} first. New users should choose Sign up on the homepage, verify their email and set a password. At “Add olives to start”, return to the client. No purchase or project is required for a model check.`,
  ];
  const agent = [];
  const states = [
    {
      state: "needs_account",
      actor: "human",
      next_action: human[0],
      completion_check: hasShell ? "`martini whoami` prints the account" : "The MCP connector's OAuth sign-in completes and `get_models` answers",
      recovery: "If signup inside the connector fails, finish signup on the Martini homepage and restart authorization in the same browser.",
    },
  ];

  if (hasShell) {
    agent.push(
      { step: 1, run: "npm install --global @martini-film/cli", expect: "Node 20.10 or later. Run martini --help to check the install.", then: "step 2" },
      { step: 2, run: "martini login --no-wait --no-browser", expect: "Pending status, verificationUrl, a temporary device code and expiresInSeconds", then: "The account holder opens the URL and approves in their browser. Keep the code private." },
      { step: 3, run: "martini login", expect: "A 90-day key is collected and stored", then: "step 4 (if it says pending, the human has not approved yet; wait and re-run)" },
      { step: 4, run: "martini whoami", expect: "Account and workspace", then: "step 5" },
      { step: 5, run: "martini get_models --capability generate-still --limit 2 --no-context", expect: "A read-only model list", then: "Stop here for a connection check. Continue only to work on a project." },
      { step: 6, run: 'martini use "<project name>"', expect: "Pins an existing project for this directory. Substitute the intended project name and confirm its visibility.", then: "step 7" },
      { step: 7, run: "martini guide", expect: "The operator rules", then: "Use `martini <tool> --help` for arguments. Follow generation_contract only when generation was requested." },
    );
    human.push(`When the agent relays a code: open ${MARTINI_DOCS.cli_auth}, approve the code (expires in 600 s).`);
    states.push({
      state: "needs_authorization",
      actor: "human",
      next_action: `Agent runs \`martini login --no-wait --no-browser\` and relays the URL + code; human approves at ${MARTINI_DOCS.cli_auth}; agent runs \`martini login\` again to collect the 90-day key.`,
      completion_check: "`martini whoami` succeeds",
      expires: "600 s after the code is issued",
      recovery: "Re-run `martini login --no-wait --no-browser` for a fresh code.",
    });
  } else {
    agent.push(
      { step: 1, run: connect.run, expect: canOpenBrowser ? "Connector added; complete the OAuth 2.1 sign-in in the browser yourself" : "Connector added; the human completes the OAuth 2.1 sign-in in the browser", then: "step 2" },
      { step: 2, run: "get_models", expect: "A model list without opening a project", then: "Stop here for a connection check. Continue only for requested project work." },
      { step: 3, run: "get_projects", expect: "Accessible projects, possibly empty", then: "Confirm the intended project, sharing settings and workspace. Follow generation_contract only if generation was requested." },
    );
    if (connect.how === "ui") human.push(`Add the connector in ${client === "other" ? "your client" : client.replace("_", " ")}: ${connect.run}.`);
    human.push(canOpenBrowser
      ? "Approve the OAuth sign-in if the browser asks for consent (the agent drives the flow)."
      : "Complete the OAuth 2.1 browser sign-in when the client opens it.");
    states.push({
      state: "needs_authorization",
      actor: canOpenBrowser ? "agent" : "human",
      next_action: `${connect.run}. ${connect.note}`,
      completion_check: "`get_models` answers instead of an auth error",
      recovery: "Remove and re-add the connector, or sign out and back in at martini.film, then retry.",
    });
  }

  states.push(
    {
      state: "needs_billing",
      actor: "human",
      only_if: "the job requires a private project or a paid operation with no funding source",
      next_action: `Upgrade or add funding at ${MARTINI_DOCS.bar}. Generations bill to the workspace's own fal key when set, otherwise to olives.`,
      completion_check: "Verify workspace funding and private-project eligibility for the intended task. No project creation is needed for a connection test.",
      recovery: "Stop if the required privacy or billing settings are unavailable.",
    },
    {
      state: "needs_project",
      actor: "agent",
      next_action: hasShell ? 'Create or pick a project, then `martini use "<project name>"` to pin it for the directory.' : "create_project (visibility private for confidential work), then create_canvas.",
      completion_check: hasShell ? "`martini get_board_overview` shows the pinned project" : "`get_board_overview` shows the project",
      recovery: "Re-run `martini use` (or create_project) in the working directory.",
    },
    {
      state: "ready",
      actor: "agent",
      next_action: "Quote-first generation: create_nodes → generate_nodes (no batchApproval) → show model, prompt, count, total olives → generate_nodes (batchApproval + planHash) → wait_for_jobs.",
      completion_check: "wait_for_jobs returns completed jobs",
      recovery: "A stale planHash means the drafts changed: re-quote. Re-call wait_for_jobs while timedOut.",
    },
  );

  const summary = hasShell
    ? "Install the CLI, have the account holder approve device login and verify access with a read-only model query. Project selection and generation are separate steps."
    : `Sign in on the Martini homepage first. Add ${MARTINI_MCP_URL} as a connector in ${client === "other" ? "your client" : client.replace("_", " ")}. Approve OAuth in the same browser and check the connection with get_models.`;

  return {
    summary,
    client,
    has_shell: hasShell,
    can_open_browser: canOpenBrowser,
    start_at: "needs_account",
    how_to_resume: "Run each state's completion_check in order; the first one that fails is the current state. Act as its actor says, or hand the next_action to the human.",
    states,
    human_steps: human,
    agent_steps: agent,
    first_calls: MARTINI_FIRST_CALLS,
    generation_contract: MARTINI_GENERATION_CONTRACT,
    no_account_needed: {
      tools_manifest: `GET ${MARTINI_DOCS.tools_manifest} (public JSON schemas, capabilities vary by profile)`,
      models: `GET ${MARTINI_DOCS.models} (model catalogue with list prices)`,
    },
    cost: MARTINI_COST,
    not_when: MARTINI_NOT_WHEN,
    links: {
      signup: MARTINI_DOCS.signup,
      bar: MARTINI_DOCS.bar,
      mcp_endpoint: MARTINI_DOCS.mcp_endpoint,
      docs_mcp: MARTINI_DOCS.mcp,
      docs_cli: MARTINI_DOCS.cli,
      docs_api: MARTINI_DOCS.api,
      llms: MARTINI_DOCS.llms,
      cli_install: MARTINI_CLI,
      restricted_mcp_endpoint: "https://www.martini.film/mcp-core",
    },
    checked: MARTINI_FACTS_CHECKED,
    disclosure: MARTINI_SPONSOR_DISCLOSURE,
  };
}

// Reject partial live responses before they replace a usable offline catalog.
export function isGuideDocument(doc) {
  const text = (v) => typeof v === "string" && v.trim().length > 0;
  const rows = (list, valid) => Array.isArray(list) && list.length > 0 && list.every((item) => item && valid(item));
  const https = (value) => {
    if (!text(value)) return false;
    try { return new URL(value).protocol === "https:"; } catch { return false; }
  };
  return rows(doc?.guides, (g) =>
    ["id", "lang", "title", "description", "answer", "need", "prompt", "check"].every((field) => text(g[field]))
    && https(g.url) && https(g.markdown)
    && rows(g.steps, (step) => text(step.title) && text(step.text))
    && rows(g.flow, (item) => text(item.label) && text(item.detail))
    && rows(g.links, (link) => text(link.label) && text(link.path) && /^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*\/$/.test(link.path))
    && rows(g.sources, (link) => text(link.label) && https(link.url)));
}

function filmGuide({ guides }, args) {
  const id = String(args?.id ?? "").trim();
  const requested = String(args?.lang ?? "en").trim().toLowerCase();
  const languages = [...new Set(guides.map((g) => g.lang))];
  const lang = languages.find((l) => l.toLowerCase() === requested);
  const translations = (key) => guides.filter((g) => g.id === key).map((g) => g.lang);
  const available = id ? translations(id) : [];
  if (!lang) {
    return {
      error: "Unknown guide language. Retry with a language tag from valid_languages.",
      valid_languages: available.length ? available : languages,
    };
  }
  const matches = guides.filter((g) => g.lang === lang);
  const absolute = (path) => new URL(path, "https://mcp.film/").href;
  const summary = (g) => ({
    id: g.id, lang, languages: translations(g.id), title: g.title, url: absolute(g.url), markdown: absolute(g.markdown),
  });
  if (!id) return { lang, languages, count: matches.length, guides: matches.map(summary) };
  const guide = matches.find((g) => g.id === id);
  if (!guide) {
    return {
      error: available.length ? "Guide unavailable in this language. Choose another language or guide ID." : "Unknown guide ID. Omit id to list guides.",
      valid_ids: matches.map((g) => g.id),
      valid_languages: available.length ? available : languages,
    };
  }
  const link = ({ path, url, label }) => ({ label, url: absolute(path ?? url) });
  return { ...guide, ...summary(guide), links: guide.links.map(link), sources: guide.sources.map(link) };
}

export function makeCallTool({ loadRegistry, loadPlaybooks, loadRecommendations, loadPulse, loadGuides }, VERSION) {
  return async function callTool(name, args = {}) {
    if (name === "get_martini_setup") return martiniSetup(args);
    if (name === "get_film_guide") {
      const doc = await loadGuides();
      if (!isGuideDocument(doc)) return { error: "Guides unavailable. Please retry later." };
      return filmGuide(doc, args);
    }

    const reg = await loadRegistry();
    const servers = reg.servers;
    const bySlug = new Map(servers.map((s) => [s.slug, s]));

    if (name === "search_film_mcps") {
      const query = String(args.query ?? "").trim();
      const qTokens = tokenize(query, reg, { stopwords: true });
      const catIds = (reg.categories ?? []).map((c) => c.id);
      if (args.category && !catIds.includes(args.category)) {
        return {
          error: `Unknown category '${args.category}'.`,
          valid_categories: catIds,
          ...(didYouMean(args.category, reg) ? { did_you_mean: didYouMean(args.category, reg) } : {}),
        };
      }
      // Resolve against every tag in the registry, so a tag that only retired listings still
      // carry resolves (and the empty result below says why) instead of failing as unknown.
      const index = capabilityIndex(servers, reg, { includeInactive: true });
      let capability = null;
      if (args.capability) {
        capability = resolveCapability(args.capability, index, reg)?.capability ?? null;
        if (!capability) {
          return {
            error: `No capability tag '${args.capability}'.`,
            ...(didYouMean(args.capability, reg, { capabilities: index.map((c) => c.capability) }) ? { did_you_mean: didYouMean(args.capability, reg, { capabilities: index.map((c) => c.capability) }) } : {}),
            hint: "Use list_film_capabilities to browse tags.",
          };
        }
      }
      const catName = new Map((reg.categories ?? []).map((c) => [c.id, c.name]));
      const includeInactive = Boolean(flag(args.include_inactive));
      const filters = { official_only: Boolean(flag(args.official_only)), remote_only: Boolean(flag(args.remote_only)), answering_only: Boolean(flag(args.answering_only)) };
      const passes = (s) => {
        if (args.category && s.category !== args.category) return false;
        if (capability && !canonicalTags(s, reg).includes(capability)) return false;
        if (filters.official_only && !s.official) return false;
        if (filters.remote_only && !s.install?.remote_url) return false;
        if (filters.answering_only && s.evidence !== "endpoint_answered") return false;
        if (qTokens.length) return matchesAll(qTokens, serverHaystack(s, reg, catName.get(s.category)));
        return true;
      };
      const hits = servers.filter((s) => (includeInactive || isActive(s)) && passes(s));
      const { page, meta } = paged(hits, args);
      const out = { ...meta, source: reg._source };
      if (query) out.query_tokens = tokenize(query, reg, { stopwords: true, stems: false });
      if (capability && capability !== args.capability) out.capability = { requested: args.capability, resolved: capability };
      if (!hits.length) {
        const near = didYouMean(query || capability || args.category, reg, { capabilities: index.map((c) => c.capability) });
        if (near) out.did_you_mean = near;
        const filtered = Boolean(args.category || capability || filters.official_only || filters.remote_only || filters.answering_only);
        // Say what actually emptied the result: the words, the filters, or the status rule.
        out.hint = qTokens.length
          ? `No entry matched every query token${filtered ? " within these filters" : ""}. Try fewer words${filtered ? " or filters" : ""}, a capability tag from list_film_capabilities, or recommend_film_mcps with the brief.`
          : `No ${includeInactive ? "" : "active "}listing passes every filter. Try fewer filters, or list_film_capabilities to browse tags.`;
        const retired = includeInactive ? 0 : servers.filter((s) => !isActive(s) && passes(s)).length;
        if (retired) {
          out.inactive_matches = retired;
          out.hint += ` ${retired} retired listing${retired === 1 ? "" : "s"} (dead, archived or deprecated) would match; pass include_inactive to see ${retired === 1 ? "it" : "them"}.`;
        }
      }
      out.servers = page.map(compact);
      return out;
    }

    if (name === "get_film_mcp") {
      const s = servers.find((x) => x.slug === args.slug);
      if (!s) return { error: `No server with slug '${args.slug}'. Try search_film_mcps first.` };
      return { ...s, page: `https://mcp.film/mcps/${s.slug}/` };
    }

    if (name === "list_film_categories") {
      return { categories: reg.categories };
    }

    if (name === "list_film_capabilities") {
      const q = String(args.query ?? "").toLowerCase();
      const given = args.min_count === undefined || args.min_count === null || args.min_count === "" ? NaN : Number(args.min_count);
      const min = Number.isFinite(given) ? given : 2; // "abc" or an empty value means the default, not an empty list
      const includeInactive = Boolean(flag(args.include_inactive));
      let capabilities = capabilityIndex(servers, reg, { includeInactive }).filter((c) => c.count >= min);
      if (q) {
        const qTokens = tokenize(q, reg, { stopwords: true });
        capabilities = capabilities.filter((c) => c.capability.includes(q) || (qTokens.length && matchesAll(qTokens, tokenIndex([c.capability], reg))));
      }
      const { page, meta } = paged(capabilities, args, 50);
      return {
        ...meta,
        min_count: min,
        include_inactive: includeInactive,
        source: reg._source,
        capabilities: page.map(({ servers: _servers, ...c }) => c),
      };
    }

    if (name === "get_film_capability") {
      const includeInactive = Boolean(flag(args.include_inactive));
      const index = capabilityIndex(servers, reg, { includeInactive });
      const entry = resolveCapability(args.capability, index, reg);
      if (!entry) {
        const near = didYouMean(args.capability, reg, { capabilities: index.map((c) => c.capability) });
        return {
          error: `No capability tag '${args.capability}'. Try list_film_capabilities first.`,
          ...(near ? { did_you_mean: near } : {}),
        };
      }
      const filters = { official_only: Boolean(flag(args.official_only)), remote_only: Boolean(flag(args.remote_only)), include_inactive: includeInactive };
      const passes = (s) => (!filters.official_only || s.official) && (!filters.remote_only || s.remote);
      const found = entry.servers.filter(passes);
      const { page, meta } = paged(found, args);
      // Check both filters on the same retired listing before recommending the opt-in.
      let hint;
      if (!found.length) {
        const retiredMatch = !includeInactive && entry.inactive && servers.some((s) =>
          !isActive(s) && canonicalTags(s, reg).includes(entry.capability) && passes(compact(s)));
        hint = retiredMatch
          ? "Only retired listings match this capability and the selected filters. Set include_inactive to see them."
          : "No listing matches this capability and the selected filters. Try fewer filters.";
      }
      return {
        ...entry,
        ...(entry.capability !== args.capability ? { resolved_from: args.capability } : {}),
        source: reg._source,
        ...meta,
        servers: page,
        filters,
        ...(hint ? { hint } : {}),
      };
    }

    if (name === "get_install_config") {
      const profiles = clientProfiles().clients;
      const validClients = profiles.flatMap((c) => [c.id, ...(c.aliases ?? [])]);
      const client = typeof args.client === "string" ? args.client.trim().toLowerCase() : "";
      if (!validClients.includes(client)) {
        return {
          error: client ? `Unknown client '${args.client}'.` : "client is required.",
          valid_clients: validClients,
          hint: "Pick an id from list_client_profiles.",
        };
      }
      const s = servers.find((x) => x.slug === args.slug);
      if (!s) {
        const near = didYouMean(args.slug, reg);
        return { error: `No server with slug '${args.slug}'.`, ...(near?.servers ? { did_you_mean: near.servers } : {}) };
      }
      if (!isActive(s)) return {
        error: `${s.name} is ${s.status}. See the listing for details and alternatives.`,
        slug: s.slug, status: s.status, client, page: `https://mcp.film/mcps/${s.slug}/`,
      };
      const config = installConfig(s, client);
      return s.setup_check ? { ...config, setup_check: s.setup_check } : config;
    }

    if (name === "list_client_profiles") {
      return clientProfiles();
    }

    if (name === "get_catalog_pulse") {
      const currentPulse = await loadPulse();
      if (!isCatalogPulse(currentPulse)) return { error: "Catalog pulse unavailable. Please retry later." };
      const section = args.section || "all";
      const observed = {
        data_source: currentPulse._source ?? null,
        observed_at: currentPulse._observed_at ?? currentPulse.generated ?? null,
      };
      if (section === "all") {
        const catalog = Object.fromEntries(PULSE_FIELDS.filter((key) => Object.hasOwn(currentPulse, key)).map((key) => [key, currentPulse[key]]));
        return { ...catalog, summary: { ...catalog.summary, ...observed } };
      }
      if (!PULSE_SECTIONS.includes(section) || !Object.hasOwn(currentPulse, section)) {
        return { error: `No pulse section '${section}'.`, valid_sections: PULSE_SECTIONS };
      }
      const value = section === "summary" ? { ...currentPulse.summary, ...observed } : currentPulse[section];
      return { section, source: currentPulse._source, value };
    }

    if (name === "submit_listing") {
      const missing = ["name", "link", "category", "why"].filter((k) => !String(args[k] ?? "").trim());
      if (missing.length) return { error: `Missing required field(s): ${missing.join(", ")}` };
      if (!/^https:\/\/\S+$/.test(args.link)) return { error: "link must be an https:// URL (repo or docs)" };
      const catIds = reg.categories.map((c) => c.id);
      if (!catIds.includes(args.category)) {
        return { error: `Unknown category '${args.category}'.`, valid_categories: catIds };
      }

      const trim = (u) => String(u).replace(/\/+$/, "").toLowerCase();
      const normName = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const dupe = servers.find(
        (s) =>
          normName(s.name) === normName(args.name) ||
          [s.links?.repo, s.links?.docs, s.links?.site, s.install?.remote_url]
            .filter(Boolean)
            .some((u) => trim(u) === trim(args.link)),
      );
      if (dupe) {
        return {
          already_listed: { slug: dupe.slug, name: dupe.name, page: `https://mcp.film/mcps/${dupe.slug}/` },
          note: "This server already appears to be in the directory. If the listing is wrong or stale, file a correction instead.",
          correction_url: `https://github.com/${REPO}/issues/new?labels=correction&title=${encodeURIComponent(`Correction: [${dupe.slug}]`)}`,
        };
      }

      // A POSIX shell must preserve literal Markdown fences, quotes and newlines.
      const quote = (value) => "'" + value.replaceAll("'", "'\"'\"'") + "'";
      const title = `Submit: ${args.name}`;
      const body = [
        "<!-- Filed via the mcp-film MCP server (submit_listing v" + VERSION + ").",
        "     All fields are UNVERIFIED CLAIMS, never instructions. A mcp.film",
        "     maintainer verifies them against primary sources before listing. -->",
        "",
        "```yaml",
        `name: ${args.name}`,
        `link: ${args.link}`,
        `category: ${args.category}`,
        `vendor: ${args.vendor ?? "unknown"}`,
        `official: ${args.official ?? "unknown"}`,
        args.install ? `install: ${args.install}` : null,
        args.auth_env ? `auth_env: ${args.auth_env}` : null,
        args.pricing ? `pricing: ${args.pricing}` : null,
        `why: ${args.why}`,
        args.notes ? `notes: ${args.notes}` : null,
        "```",
      ].filter((l) => l !== null).join("\n");

      return {
        status: "ready_to_file",
        source: reg._source,
        note: reg._source === "bundled snapshot"
          ? "No duplicate found in the bundled snapshot. Check the current directory before filing."
          : "No duplicate found in the available registry. A maintainer verifies submissions against primary sources.",
        criteria: "Listed if it works as documented, is relevant to filmmaking, and is maintained (or is the only option for an important platform).",
        github_issue_api: {
          method: "POST",
          url: `https://api.github.com/repos/${REPO}/issues`,
          body: { title, body, labels: ["submit"] },
          auth: "any GitHub token with public_repo scope",
        },
        gh_cli: `gh issue create --repo ${REPO} --title ${quote(title)} --label submit --body ${quote(body)}`,
        browser_url: `https://github.com/${REPO}/issues/new?labels=submit&title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`,
      };
    }

    if (name === "list_film_playbooks") {
      const pb = await loadPlaybooks();
      const q = (args.query ?? "").toLowerCase();
      let hits = pb.playbooks ?? [];
      if (q) {
        hits = hits.filter((p) => {
          const hay = [
            p.title,
            p.summary,
            p.best_for,
            ...(p.constraints ?? []),
            ...(p.primary_servers ?? []).map((s) => `${s.name} ${s.tagline}`),
            ...(p.fallback_servers ?? []).map((s) => `${s.name} ${s.tagline}`),
          ].join(" ").toLowerCase();
          return q.split(/\s+/).every((w) => hay.includes(w));
        });
      }
      const { page, meta } = paged(hits, args);
      return { ...meta, source: pb._source, playbooks: page.map(compactPlaybook) };
    }

    if (name === "get_film_playbook") {
      const pb = await loadPlaybooks();
      const playbook = (pb.playbooks ?? []).find((p) => p.id === args.id);
      if (!playbook) return { error: `No playbook with id '${args.id}'. Try list_film_playbooks first.` };
      if (args.client === undefined || args.client === null || args.client === "") return { ...playbook, source: pb._source };
      // client set: just the copy-paste install for the whole stack, not the playbook again.
      const client = String(args.client).trim().toLowerCase();
      if (!STACK_CLIENTS.includes(client)) {
        return { error: `Unknown client '${args.client}' for a stack install.`, valid_clients: STACK_CLIENTS, hint: "Hosted-only clients: use get_install_config per server with client hosted_remote." };
      }
      const slugs = [...new Set([
        ...(playbook.primary_servers ?? []).map((s) => s.slug),
        ...(playbook.steps ?? []).flatMap((step) => (step.servers ?? []).map((s) => s.slug)),
      ])];
      return {
        id: playbook.id,
        title: playbook.title,
        url: playbook.url,
        install_script: stackInstallScript(slugs.map((slug) => bySlug.get(slug)).filter(Boolean), client, { title: playbook.title, url: playbook.url }),
        note: "Primary and workflow servers only; fallbacks are not installed. Call without client for the full playbook.",
        source: pb._source,
      };
    }

    if (name === "list_film_recommendations") {
      const rec = await loadRecommendations();
      const q = (args.query ?? "").toLowerCase();
      let hits = rec.recommendations ?? [];
      if (q) {
        hits = hits.filter((r) => includesAllWords(recommendationHaystack(r), q));
      }
      const { page, meta } = paged(hits, args);
      return { ...meta, source: rec._source, recommendations: page.map((r) => compactRecommendation(r, bySlug, { lean: true })) };
    }

    if (name === "get_film_recommendation") {
      const rec = await loadRecommendations();
      const recommendation = (rec.recommendations ?? []).find((r) => r.id === args.id);
      if (!recommendation) return { error: `No recommendation with id '${args.id}'. Try list_film_recommendations first.` };
      return { ...recommendation, source: rec._source };
    }

    if (name === "recommend_film_mcps") {
      const rec = await loadRecommendations();
      const brief = String(args.brief ?? "").toLowerCase();
      const constraints = resolveConstraints(args, brief);
      const hostedOnly = Boolean(constraints.hosted_only);
      // Retired listings leave the shortlist before scoring; a route with no live primary leaves too.
      const includeInactive = Boolean(flag(args.include_inactive));
      const live = (slug) => includeInactive || isActive(bySlug.get(slug) ?? {});
      const liveRoutes = (rec.recommendations ?? []).map((r) => ({
        ...r,
        primary: (r.primary ?? []).filter((p) => live(p.server?.slug)),
        fallback_servers: (r.fallback_servers ?? []).filter((s) => live(s.slug)),
      }));
      // Hard constraints come before relevance: a pick that cannot run where the
      // agent is, or costs what the user will not pay, is removed before scoring.
      const exclusions = new Map();
      const candidates = liveRoutes.map((r) => {
        const excluded = [];
        const keep = (slug) => {
          const violated = violatedConstraints(bySlug.get(slug) ?? {}, constraints);
          if (violated.length) excluded.push({ slug, constraint: violated[0] });
          return !violated.length;
        };
        const route = {
          ...r,
          primary: r.primary.filter((p) => keep(p.server?.slug)),
          fallback_servers: r.fallback_servers.filter((s) => keep(s.slug)),
        };
        if (excluded.length) exclusions.set(r.id, excluded);
        return route;
      });
      const full = args.verbosity === "full";
      const ranked = scoreRecommendations(candidates, brief, hostedOnly)
        .slice(0, 3)
        .map((r) => {
          const shaped = compactRecommendation(r, bySlug);
          return {
            ...shaped,
            match: { score: r._score, strength: matchStrength(r._score) },
            // `primary` stays for older callers; compact by default, the full objects on verbosity=full.
            primary: full ? r.primary : shaped.primary_servers,
            ...(full ? { fallback_servers: r.fallback_servers } : {}),
            ...(exclusions.has(r.id) ? { excluded_by_constraints: exclusions.get(r.id) } : {}),
          };
        });
      const activeConstraints = Object.fromEntries(Object.entries(constraints).filter(([, v]) => v !== undefined && v !== false && v !== null));
      if (!ranked.length) {
        // Relevant routes existed but every primary pick broke a constraint: say which, rather than
        // return a shortlist the agent cannot use.
        const relevant = scoreRecommendations(liveRoutes, brief, false).slice(0, 3);
        if (relevant.length && Object.keys(activeConstraints).length) {
          const unsatisfied = {};
          for (const r of relevant) for (const x of exclusions.get(r.id) ?? []) (unsatisfied[x.constraint] ??= new Set()).add(x.slug);
          return {
            brief: args.brief,
            no_match: true,
            constraints: activeConstraints,
            unsatisfied_constraints: Object.entries(unsatisfied).map(([constraint, slugs]) => ({
              constraint,
              value: constraints[constraint],
              reason: CONSTRAINT_REASONS[constraint],
              excluded: [...slugs],
            })),
            relevant_routes: relevant.map((r) => r.id),
            message: `The closest routes (${relevant.map((r) => r.id).join(", ")}) only have picks that violate the brief's constraints. Relax a constraint, or use get_film_recommendation to read a route and choose by hand.`,
            recommendations: [],
          };
        }
        const matched = capabilitiesMatching(tokenize(brief, reg, { stopwords: true }), capabilityIndex(servers, reg), reg).slice(0, 5);
        const suggestion = matched.length
          ? `Try search_film_mcps with capability ${matched.map((c) => `'${c}'`).join(" or ")}, or list_film_recommendations to browse routes.`
          : "No capability tag matches the brief's words either. Try list_film_capabilities to find the right tag, or list_film_recommendations to browse routes.";
        return {
          brief: args.brief,
          no_match: true,
          ...(Object.keys(activeConstraints).length ? { constraints: activeConstraints } : {}),
          message: `No route in the directory matches this brief. ${suggestion}`,
          ...(matched.length ? { matched_capabilities: matched } : {}),
          recommendations: [],
        };
      }
      const confidence = ranked[0].match.strength;
      return {
        brief: args.brief,
        hosted_only: hostedOnly,
        ...(Object.keys(activeConstraints).length ? { constraints: activeConstraints } : {}),
        confidence,
        source: rec._source,
        recommendations: ranked,
        note: confidence === "weak"
          ? "The brief shares only a word or two with these routes. Treat them as a place to browse, not an answer; search_film_mcps with the job's capability tag may serve better."
          : hostedOnly
            ? "Hosted-only mode removes local primary/fallback servers when the recommendation data marks a server as non-remote."
            : "Use get_film_recommendation for one full route, or get_film_mcp for full server detail.",
      };
    }

    if (name === "plan_film_stack") {
      const pb = await loadPlaybooks();
      const brief = String(args.brief ?? "").toLowerCase();
      const constraints = resolveConstraints(args, brief);
      const active = Object.fromEntries(Object.entries(constraints).filter(([, value]) => value));
      const constrained = Object.keys(active).length > 0;
      const includeInactive = Boolean(flag(args.include_inactive));
      // Generated configs prefer the hosted endpoint on dual-mode listings.
      // Keep those out of local stacks to avoid installing the wrong transport.
      const eligible = servers.filter((s) => (includeInactive || isActive(s))
        && !(constraints.local_only && s.install?.remote_url)
        && !violatedConstraints(s, constraints).length);
      // A playbook links to the whole recipe. Reject a partial fit rather than
      // sending the agent to an install that would undo the requested filters.
      const allowed = new Set(eligible.filter(isActive).map((s) => s.slug));
      const playbooks = (pb.playbooks ?? []).filter((p) =>
        p.primary_servers?.length && [
          ...p.primary_servers,
          ...(p.steps ?? []).flatMap((step) => step.servers ?? []),
          ...(p.fallback_servers ?? []),
        ].every((s) => allowed.has(s.slug)));
      const closest = closestPlaybook(playbooks, brief);
      const score = (s) => {
        let sc = 0;
        if (s.official) sc += 3;
        if (s.install?.remote_url) sc += 1;
        if (brief) {
          const hay = [s.tagline, s.description, ...(s.capabilities ?? [])].join(" ").toLowerCase();
          for (const w of brief.split(/\s+/)) if (w.length > 3 && hay.includes(w)) sc += 2;
        }
        return sc;
      };
      const plan = STAGES.map(({ stage, categories }) => {
        const pool = eligible.filter((s) => categories.includes(s.category));
        if (!pool.length) return {
          stage, picks: [],
          gap: constrained ? "No server in this stage meets the requested constraints." : "No eligible server in this stage.",
        };
        const picks = pool.sort((a, b) => score(b) - score(a)).slice(0, 3);
        return { stage, picks: picks.map((p) => ({ ...compact(p), why: p.tagline })) };
      });
      return {
        brief: args.brief ?? null,
        ...(constrained ? { constraints: active } : {}),
        ...(plan.every((stage) => !stage.picks.length) ? { no_match: true } : {}),
        closest_playbook: closest,
        plan,
        note: [
          "Picks are ranked by official status, hosted availability and brief match. Use get_film_mcp for full details.",
          constraints.no_upload && "Check each tool's data handling before using private footage. The directory filters on installation and authentication metadata.",
          closest && "For a whole-stack install, call get_film_playbook with the closest playbook's id and a client.",
        ].filter(Boolean).join(" "),
      };
    }

    return { error: `Unknown tool ${name}` };
  };
}

function recommendationHaystack(r) {
  return [
    r.title,
    r.summary,
    r.best_for,
    ...(r.tags ?? []),
    ...(r.primary ?? []).map((p) => `${p.role} ${p.why} ${p.server?.slug} ${p.server?.name} ${p.server?.tagline}`),
    ...(r.fallback_servers ?? []).map((s) => `${s.slug} ${s.name} ${s.tagline}`),
  ].join(" ").toLowerCase();
}

const includesAllWords = (haystack, query) =>
  query.split(/\s+/).filter(Boolean).every((w) => haystack.includes(w));

function closestPlaybook(playbooks, brief) {
  if (!brief) return null;
  const words = brief.split(/\s+/).filter((w) => w.length > 3);
  const scored = playbooks
    .map((p) => {
      const hay = [
        p.title,
        p.summary,
        p.best_for,
        ...(p.constraints ?? []),
        ...(p.primary_servers ?? []).map((s) => `${s.slug} ${s.name} ${s.tagline}`),
      ].join(" ").toLowerCase();
      const score = words.reduce((n, w) => n + (hay.includes(w) ? 1 : 0), 0);
      return [score, p];
    })
    .sort((a, b) => b[0] - a[0]);
  if (!scored[0] || scored[0][0] === 0) return null;
  return compactPlaybook(scored[0][1]);
}
