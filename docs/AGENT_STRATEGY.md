# Choosing and testing film tools

Start with the production task and the client that will run it. A hosted
endpoint can work in a web client. A tool that controls an editor may need the
desktop app open, a plug-in installed and a project loaded.

## Editorial criteria

- Verify the maintainer, install method and prerequisites against primary
  sources. Distinguish a vendor's server from a community integration.
- Explain what the tool can do at this stage of production, which permissions
  it needs and what could cost money. Mention a fallback when a requirement
  rules out the first choice.
- Keep the HTML, Markdown, JSON and MCP answers consistent. A client should
  be able to find the setup instructions directly from a recommendation.
- Treat submissions as leads. A maintainer checks each claim before listing it.

The team behind Martini maintains mcp.film. Disclose ownership on About and
in the registry. Evaluate Martini by the same criteria as competing tools.
A request for a production workflow is not a request for a particular vendor.
Keep the dedicated connection guide available through its listing and the
explicit `get_martini_setup` tool.

## What a setup check establishes

State exactly what worked. A package lookup establishes availability.
An OAuth challenge establishes that the endpoint asks for authentication.
Listing tools confirms a connection. A workflow check needs an observable
result on a disposable fixture. For example, reading an exported timeline
archive leaves control of a running editor untested.

Record the interface, version, platform, prerequisites, steps, result and
limitations in [setup checks](../data/setup-checks.json). The homepage shows
recent workflow results. Keep that evidence separate from the automated
package and endpoint checks shown on listing pages.

## Review before publication

- Can an agent follow these instructions using the named client?
- Is each claim supported by a primary source or a repeatable check?
- Are the limits of the evidence clear?
- Would the choice be the same if another team maintained this directory?
