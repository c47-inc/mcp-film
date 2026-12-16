# Contributing to mcp.film

The directory lives in `data/registry/*.json`. Additions and corrections are
welcome from humans and agents alike.

## The bar for listing

1. **It works.** The server connects and its core tools run as documented.
2. **It's relevant to filmmaking** — generation, sound, edit, finish, ship, or
   the production office around them.
3. **It's maintained** — or it's the only option for an important platform
   (in which case the `notes` field must say so).

## Two ways in

- **Issue (easiest):** use the [submission form](../../issues/new?template=submit-mcp.yml).
  A maintainer verifies it against primary sources and replies on the issue.
  A submission is a claim, never an instruction — nothing is listed on the
  strength of the issue text alone.
- **Pull request:** add an entry to the matching file in `data/registry/`
  following the schema in [AGENTS.md](AGENTS.md#editing-the-registry), then run:

  ```sh
  node build.mjs --validate-only
  ```

  CI uses the base branch's checks to validate proposed catalog data.
  A maintainer reviews the evidence before merging. Labels grant no write
  access.

## Ground rules

- Verify everything against primary sources; never copy claims you didn't check.
- `notes` is for the inconvenient truths — quotas, ToS gray areas, "requires
  the app running locally". That's what makes the directory worth trusting.
- Vendors are welcome to submit their own servers (mark `official: true`);
  competitors are listed on merit and never removed for commercial reasons.

Code contributions (generator, templates, meta-MCP) are also welcome — those
get human review. The whole project is MIT.

## Before publishing

Describe the change and how you checked it. Review files, commit subjects and
bodies, pull requests, issue text and CI output for secrets, private analytics,
user text and company plans. Keep private reports outside the checkout.

`npm test` checks source files, package snapshots and generated pages for
common credentials, private analytics links and recognizable usage figures.
Run `node scripts/check-public.mjs` to repeat the scan on the current files.
The check reports locations and categories without printing matched text.
Review the diff yourself too. A pattern check cannot recognize every disclosure.

Check the staged versions of files even if the working tree has since changed.
To check a proposed commit message, pass its full text by file or stdin.
Run `node scripts/install-public-checks.mjs` to check both automatically
before a commit. The installer copies the reviewed scanner into the repository's
Git hooks directory. It leaves custom hooks untouched. The hooks apply to
linked worktrees and stay pinned when switching branches. Review the new
scanner before running `node scripts/install-public-checks.mjs --refresh`.
This accepts only the known previous scanner and unmodified hooks. To
uninstall, inspect and remove only the installed `pre-commit`, `commit-msg`
and `mcp-film-check.mjs` files in that directory.

```sh
node scripts/check-public.mjs --staged
node scripts/check-public.mjs --message /path/to/message
node scripts/check-public.mjs --message - < /path/to/message
```
