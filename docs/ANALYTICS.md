# Analytics and privacy

The browser sends interaction events to PostHog only on the configured
site origin. Local and preview builds skip that initialization. The Cloudflare worker
records request metadata for the directory and the hosted MCP endpoint,
including requests from clients that do not run JavaScript. GitHub Pages
serves static files without running this worker.

## Data boundaries

- Search and routing events record input lengths and the outcome. Keep raw
  queries, brief text, extracted words, MCP arguments and clipboard contents
  out of these events.
- Feedback includes the text a reader explicitly submits. Leave credentials,
  private project details and personal information out of feedback.
- The directory uses the same referral tagging for vendor site and docs
  links. A click or copy cannot establish that an installation succeeded.
- Keep exports, user text, analytics reports and private dashboard URLs away
  from repository files, public issues, pull requests and CI logs. The
  [catalog pulse](https://mcp.film/pulse/) describes public directory data.

## Configuration

The browser reads the public event ingestion token and host from
`data/site.json`. The build also uses these defaults for the worker. Keep
personal API keys and other credentials out of this file.

| Setting | Location | Purpose |
| --- | --- | --- |
| `POSTHOG_KEY` | Pages variable | Optional override for the worker's public ingestion token. |
| `POSTHOG_HOST` | Pages variable | Optional override for the ingestion host. |
| `ANALYTICS_SALT` | Pages secret | Private salt for hashing the IP address and user agent into a pseudonymous client ID. Without this secret all edge events use one anonymous ID, so client counts are unavailable. |
| `ANALYTICS_DEBUG_UA` | Pages variable | Optional diagnostic capture of the user agent. Leave disabled in normal operation. |
| `POSTHOG_API_KEY`, `POSTHOG_PROJECT_ID` | GitHub Actions secrets | Optional production monitor access. The monitor checks for receipt of a recent edge event and reports only the check status. |

See [deployment setup](SETUP.md) for hosting and workflow configuration.

## Browser events

| Event | Fields |
| --- | --- |
| `mcpfilm_pageview` | `path`, `page` |
| `mcpfilm_search_submit` | `query_len`, `page`, `path`, `placement` |
| `mcpfilm_search` | `query_len`, server `results`, `guide_match`, `category`, `quick`, `page`, `path` |
| `mcpfilm_search_no_results` | Same fields as search, when neither a server nor a guide matched. |
| `mcpfilm_filter` | `category`, `quick`, `results` |
| `mcpfilm_show_more` | `category`, `page`, `path` |
| `mcpfilm_server_view` | `slug`, `category`, `official`, `remote`, `featured`, `pricing`, `is_martini`, `path` |
| `mcpfilm_server_impression` | `slug`, `source_section`, `category`, `official`, `remote`, `is_martini`, `page`, `path` |
| `mcpfilm_open_server` | `slug`, `from`, optional `source_section`, `playbook`, `playbook_section`, `playbook_stage`, `recommendation` |
| `mcpfilm_open_playbook` | `playbook`, `from` |
| `mcpfilm_playbook_server` | `slug`, `playbook`, `section`, `stage` |
| `mcpfilm_open_recommendation` | `recommendation`, `from` |
| `mcpfilm_recommendation_server` | `slug`, `recommendation` |
| `mcpfilm_open_capability` | `capability`, `from` |
| `mcpfilm_capability_server` | `slug`, `capability` |
| `mcpfilm_brief_route` | `source`, `hosted_only`, `brief_len`, `top_recommendation`, `top_score`, `top_playbook`, `includes_martini`, `result_count` |
| `mcpfilm_copy` | `slug`, `kind`, `method`, `label`, `page`, `path` |
| `mcpfilm_copy_page` | `slug`, `page`, `path` on successful whole-page copies. No copied text or connection event. |
| `mcpfilm_connect_open` | `slug`, `page`, `path` when the Connect dialog opens |
| `mcpfilm_connect_action` | `slug`, `page`, `path`, `client`, `action` (link click `open` or successful `copy`) |
| `mcpfilm_connect` | `slug`, `method`, `label`, `page`, `path` |
| `mcpfilm_feedback` | `slug`, `text` |
| `mcpfilm_sponsor_impression` | `sponsor`, `placement`, `to`, `page`, `path`, optional `source_slug`, `label` |
| `mcpfilm_sponsor_click` | `sponsor`, `placement`, `to`, `from`, `trigger`, `page`, optional `source_slug`, `label` |
| `mcpfilm_outbound` | `to` (host only), `from`, `trigger` |

Connect measures setup intent. A link click cannot confirm an app opened or a
server connected. Copying a command, URL or config in the dialog also emits
`mcpfilm_copy` and `mcpfilm_connect` with `source=connect_dialog` and no snippet.
Count distinct visitors across these events. A setup prompt or whole-page copy
does not count as a config copy. Clipboard requests for Markdown carry
`X-MCPFilm-Copy: page` so the edge worker excludes them from agent traffic.

## Edge events

The worker sends `mcpfilm_edge_request`. The exact properties depend on the
route and the request headers.

| Field | Meaning |
| --- | --- |
| `path` | URL path without query values. |
| `rpc_query_len` | Input length for MCP tools that take a query or brief. |
| `surface` | Requested resource type, such as `listing-page` or `registry-json`. |
| `route_group` | Route family, such as `server`, `capability` or `playbook`. |
| `slug`, `category`, `capability` | Parsed route identifiers when the path is about one server, category, or capability. |
| `is_martini` | `true` for Martini listing/JSON/markdown traffic. |
| `traffic_kind` | `human_browser`, `agent`, `crawler`, or `unknown`. |
| `agent_family` | Best-effort family such as `chatgpt`, `claude`, `perplexity`, `mcp-client`, `developer-agent`, `script`, or the agent-readable surface name. |
| `status` | HTTP status returned by the static asset layer. |
| `country`, `colo`, `asn` | Coarse Cloudflare request metadata. |
| `sec_fetch_site`, `sec_fetch_mode`, `sec_fetch_dest` | Browser request context where available. |
| `verified_bot`, `verified_bot_category` | Cloudflare bot classification where available. |
| `referrer_domain` | Hostname of a valid referring URL when supplied. |

## Legacy redirects

Existing links to `/go/martini` redirect to the configured destination. The
worker uses `mcpfilm_martini_handoff` to distinguish these redirects from
ordinary browser clicks. A redirect can also come from a crawler or prefetch.

## Interpreting the events

An edge request, a browser page view and an MCP tool call measure different
actions. The same visit can generate several events. Request headers can
suggest a client family, but a generic user agent or missing referrer does
not identify a person, a specific tool or a source of traffic. Hosting rules
can affect a request before or after the worker runs. Use the production
monitor to check the response the client received.
