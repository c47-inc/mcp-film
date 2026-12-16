# Deployment checklist

## 1. Check the default branch

The workflows in this repository deploy from `main`. Scheduled workflows
run on the repository's default branch.

## 2. Enable GitHub Pages fallback

In the repository's **Settings → Pages → Build and deployment**, choose
**GitHub Actions** as the source. Run **Build & Deploy** once and confirm
the site is live at the `*.github.io` URL.

GitHub Pages serves the static files. The hosted MCP endpoint and edge
request handling require the worker.

## 3. Configure Cloudflare Pages

The build emits the worker at `dist/_worker.js`. Use these build settings.

| Setting | Value |
| --- | --- |
| Repository | `c47-inc/mcp-film` |
| Production branch | `main` |
| Build command | `node build.mjs` |
| Build output directory | `dist` |
| Root directory | `/` |

Add `mcp.film` as the custom domain on the Cloudflare Pages project. Configure
`ANALYTICS_SALT` as a Pages secret for the worker's hashed client identifiers.
See [analytics and privacy](ANALYTICS.md) for event fields and configuration.

If moving the domain from GitHub Pages, replace the old Pages records
in **Cloudflare → mcp.film → DNS → Records** with these entries.

| Type | Name | Target | Proxy |
| --- | --- | --- | --- |
| `CNAME` | `@` | `mcp-film.pages.dev` | Proxied |
| `CNAME` | `www` | `mcp-film.pages.dev` | Proxied |

The generated worker redirects `www.mcp.film` to `mcp.film`.

### Troubleshoot access

Check the public response after deployment. The monitor exercises the
directory, Markdown and JSON routes, redirects, and MCP initialization.

```sh
curl -I https://mcp.film/llms.txt
node scripts/monitor-production.mjs
```

If a client receives a 403, check the affected route, method and response
status in the hosting provider's security logs. A request can fail outside
the worker. Verify any targeted fix from the client's perspective and keep
unrelated protections in place. Keep raw diagnostics private.

## 3b. If staying on GitHub Pages, point mcp.film there

For a static deployment, use these DNS records for `mcp.film`.

| Type | Host | Value |
| --- | --- | --- |
| A | `@` | `185.199.108.153` |
| A | `@` | `185.199.109.153` |
| A | `@` | `185.199.110.153` |
| A | `@` | `185.199.111.153` |
| AAAA (optional) | `@` | `2606:50c0:8000::153` … `:8003::153` |
| CNAME | `www` | `c47-inc.github.io` |

In **Settings → Pages → Custom domain**, enter `mcp.film`, wait for the DNS
check, and tick **Enforce HTTPS**. (The build already emits the `CNAME` file.)

## 4. Add repository secrets

Configure these values under **Settings → Secrets and variables → Actions**.

| Secret | Needed for | Notes |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare Pages deploy | Grant Pages edit access to the account serving the site. |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare Pages deploy | Account that owns the Pages project. |
| `POSTHOG_API_KEY` | Optional production monitor | A key with query-read access scoped to the analytics project. |
| `POSTHOG_PROJECT_ID` | Optional production monitor | The matching project ID. |
| `MCP_REGISTRY_KEY` | MCP Registry release | The private key matching the published domain proof. |

Only the production monitor uses the two PostHog settings. It skips the
ingestion check when either is missing. The HTTP checks still run. Actions
shows a pass or failure. Inspect detailed diagnostics privately.
Keep query credentials out of build inputs, agent jobs and published assets.

## 5. Configure automation

Allow Actions to open the daily health pull request. Review branch protections
and configure failure notifications. Keep `submit`, `correction`, `curator-lead`
and `automation-failure` labels for triage. No label authorizes a merge.

The health workflow checks the exact staged update and pins the PR head
before merging. It can open a single generic failure issue. Endpoint health
is the only recurring GitHub job. Curator review and production checks run
separately. Keep their read-only Actions workflows disabled unless a manual
fallback is needed. Verify that the default branch has no schedule on either
fallback before enabling it. Keep the catalog PR check read-only.
Keep detailed test output, raw endpoint responses and unpublished proposals
out of public logs, issues and artifacts.

## 6. Search engines

- In **Google Search Console**, verify the `mcp.film` domain property by DNS
  and submit `https://mcp.film/sitemap.xml`.
- Import the verified site into **Bing Webmaster Tools**.
- The deployment workflow submits URLs to **IndexNow**. The build publishes
  its verification file at the site root.

## 7. Publish the directory MCP server

A change to `packages/mcp-server/package.json` on `main` triggers
[`release.yml`](../.github/workflows/release.yml). A push publishes only when the version changes.
Manual releases also run the full test suite. Reserve version bumps for an approved release.

- Configure npm trusted publishing for `mcp-film` with the owner and repository
  from this checkout and the workflow filename `release.yml`.
- The build publishes an Ed25519 public key at `/.well-known/mcp-registry-auth`.
  Keep the matching private key in the `MCP_REGISTRY_KEY` Actions secret.
  The MCP Registry step skips publication if the secret is missing.
- Review the package files, including the generated snapshots, before a
  release. The package can load the current directory at runtime.

## What runs when

| Workflow | Trigger | What it does |
| --- | --- | --- |
| Build & Deploy | push to main / manual | builds `dist/`, publishes to Pages |
| Production Monitor | manual fallback | checks custom-domain, `www`, Pages fallback, agent-user-agent access, and optional PostHog edge ingestion |
| Curator | manual fallback | reports a review queue and searches for new repositories |
| Catalog checks | pull request with catalog changes to main | validates data with the base branch tools and leaves merging to maintainers |
| Endpoint health | daily / manual | refreshes automated checks in `data/health.json` |
| Release | package version change on main / manual | publishes the directory MCP server |
