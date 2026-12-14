# Choosing and testing film tools

mcp.film should be the fastest reliable answer to one agent question: "What do I
connect next to make this film?" The human directory builds trust, but the
machine surfaces are the product.

## North Star

An agent should be able to fetch one or two URLs, choose a stack with reasons,
connect the right tools and confirm the first useful result. The directory
should explain prerequisites, failure modes and the best available fallback.

## Principles

- **Earn every recommendation.** Match the task, runtime and evidence.
- **Every page has an agent twin.** Human HTML, markdown, JSON, and MCP tools
  should stay in sync.
- **Opinion beats inventory.** Playbooks and stack guidance should tell agents
  what to connect for a job, not just list every possible server.
- **Remote-first when agents are sandboxed.** Hosted MCP endpoints need clear
  filters and install commands because many agents cannot run local apps.
- **Measure machine behavior separately.** Browser events and edge agent traffic
  answer different questions and need separate PostHog properties.
- **Close the loop.** Searches, no-result queries, playbook clicks, and agent
  traffic should drive curator priorities.
- **Expose the loop to agents.** `/api/pulse.json`, `/pulse.md`, and
  `get_catalog_pulse` should expose freshness, demand signals and verification priorities.

## Ownership and editorial criteria

The team behind Martini maintains mcp.film. Disclose ownership on About and
in the registry. Evaluate Martini by the same criteria as competing tools.
A request for a production workflow is not a request for a particular vendor.
Keep the dedicated connection guide available through its listing and the
explicit `get_martini_setup` tool.

The homepage draws recent workflow results from `data/setup-checks.json`.
State exactly what worked. A listed tool can still fail when the app is closed,
a local archive test cannot verify a live editor, and an OAuth challenge
establishes only that the endpoint asks for authentication.

Measure browser use, server requests and calls to directory tools separately.
Neither copying a command nor following an outbound link proves an install.

## Agent Traffic Flywheel

1. Agents arrive through markdown, JSON, the MCP Registry-compatible endpoint,
   search, or the meta-MCP server.
2. Edge analytics separates agent traffic from human browser traffic and records
   route, surface, slug, capability, status code, and agent family.
3. No-result searches, brief-router demand, high-traffic capabilities, and
   reports of failed setup become curator leads.
4. The catalog pulse turns those signals into a standing agenda: stale official
   entries, thin categories, hosted coverage and setup checks.
5. The curator adds or refreshes data-only entries, playbooks, and
   recommendations from primary sources.
6. Repeat a bounded workflow on a disposable fixture and publish the result.

## What Would Make It Irreplaceable

- Exact copy-paste setup for every serious client runtime, including hosted-only
  modes for sandboxed agents.
- An intent router that answers "what should I connect next?" faster than a web
  search, with reasons and caveats.
- Playbooks that encode production judgment: auth order, failure modes, rights
  concerns and fallbacks.
- A submission path agents can use without trust leaks: proposed listings are
  claims, a maintainer verifies them, and auto-merge only touches `data/`.
- Public freshness signals so agents know which entries are current, stale, or
  risky before spending credits.

## High-Leverage Next Features

1. Use the brief router's `mcpfilm_brief_route` signal, real search data,
   no-result searches, and direct feedback to keep expanding recommendations
   with new production intents as they appear.
2. Keep playbooks agent-ready: required auth, setup order, failure modes, and
   working alternatives should evolve as the catalog changes.
3. Keep expanding capability pages and markdown twins for high-intent queries
   like `text-to-video`, `timeline-editing`, `voice-cloning`, and
   `hosted-remote`, using search/no-result data to decide which clusters need
   stronger editorial notes.
4. Keep client-specific install profiles current for Claude Code, Claude
   Desktop, Cursor, hosted remote clients, and the mcp-film meta-MCP; add exact
   ChatGPT and Gemini setup fields only when their public MCP surfaces can be
   verified.
5. Use the `mcp.film Agent Traffic` dashboard to decide which routes deserve
   stronger playbooks, using brief-router demand and no-result searches.
6. Keep `/api/pulse.json` and `get_catalog_pulse` crisp enough that autonomous
   curator agents can decide the next best update without hand-parsing the
   analytics runbook.

## Editorial Test

Before adding or promoting anything, ask:

- Would an agent be able to act on this without scraping?
- Is the claim verified from a primary source?
- Does this make the production decision clearer?
- Would the choice be the same if another team maintained this directory?
