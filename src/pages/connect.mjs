import { claudeCodeCmd, cursorServer, desktopConfig, esc, isInactive, KEY_URL_RE, remoteHeaders, remoteTransport } from "./_shared.mjs";

// Only hand off complete, credential-free configurations. Keep setup wizards,
// placeholder paths and custom headers in the listing's manual instructions.
// https://cursor.com/docs/context/mcp/install-links
// https://code.visualstudio.com/api/extension-guides/ai/mcp
export function appLinks(s) {
  if (isInactive(s) || remoteHeaders(s).length || s.auth.type === "api_key") return null;
  const config = cursorServer(s);
  if (!config || config.env) return null;
  const { url, command, args } = config;
  if (url) {
    if (!/^https:\/\/[\w./:~-]+$/.test(url) || remoteTransport(s) === "SSE") return null;
  } else {
    // Do not turn arbitrary registry commands into executable links.
    const demo = s.slug === "filmcraft" && command === "filmcraft-cli" && args.join(" ") === "mcp --demo";
    const packaged = (command === "npx" || command === "uvx")
      && /^(?:-y )?(?:@[\w-]+\/)?\w[\w-]*(?:@[\w.-]+)?$/.test(args.join(" "));
    if (!demo && !packaged) return null;
  }
  const encoded = Buffer.from(JSON.stringify(config)).toString("base64");
  const vscode = { name: s.slug, type: url ? "http" : "stdio", ...config };
  return {
    cursor: `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(s.slug)}&config=${encodeURIComponent(encoded)}`,
    vscode: `vscode:mcp/install?${encodeURIComponent(JSON.stringify(vscode))}`,
    codex: `codex mcp add ${s.slug} ${url ? "--url " + url : "-- " + [command, ...args].join(" ")}`,
    target: url || [command, ...args].join(" "),
  };
}

const filmcraftMac = "https://github.com/storytold/filmcraft/releases/download/v0.21.1/filmcraft-cli-0.21.1-macos-universal.zip";

export function connectDialog(s, site) {
  if (isInactive(s)) return "";
  const links = appLinks(s);
  const headers = remoteHeaders(s);
  const filmcraft = s.slug === "filmcraft" && links?.target === "filmcraft-cli mcp --demo"
    && s.setup_check?.version === "FilmCraft 0.21.1";
  const guide = s.install.docs_url || s.links.docs || s.links.repo;
  const manual = s.setup_check ? "#setup-check" : "#connect";
  const copy = (client, label, action, text, next) =>
    `<button type="button" class="connect-choice" data-client="${client}" data-value="${esc(text)}" data-next="${esc(next)}"${client === "assistant" ? " autofocus" : ""}>${label}<span>${action}</span></button>`;
  const open = (client, label, href) =>
    `<a class="connect-choice" data-client="${client}" href="${esc(href)}">${label}<span>Open app ↗</span></a>`;
  const cc = links && claudeCodeCmd(s);
  const desktop = links && !s.install.remote_url && desktopConfig(s);
  const prompt = [
    `Help me connect ${s.name} to my MCP client using ${site.url}/mcps/${s.slug}.md`,
    links && `Use ${links.target}`,
    "Check the prerequisites and existing connections first. Ask which client to use if unclear.",
    filmcraft && `Use the demo only. Leave my own projects untouched. If filmcraft-cli is missing on macOS, offer to install the signed CLI from ${filmcraftMac}`,
    "Ask before installing software or changing settings. Let me handle sign-in and secrets. Do not spend credits.",
    filmcraft ? "Verify with sequence_inspect and report the timeline name and frame count." : "Verify by listing tools and tell me if anything is still missing.",
  ].filter(Boolean).join("\n");
  let intro = "";
  if (filmcraft) {
    intro = `Try the demo first. On Mac, <a href="${filmcraftMac}" data-client="download">download the CLI</a>, unzip it and put <code>filmcraft-cli</code> on your PATH.`;
  } else if (s.setup_check) {
    const first = s.setup_check.steps[0].text;
    const url = KEY_URL_RE.exec(s.auth.key_url)?.[1];
    intro = url && first.includes(url)
      ? esc(first).replace(esc(url), `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a>`)
      : esc(first);
  } else if (headers.length) {
    intro = `This server requires ${headers.map(h => `<code>${esc(h)}</code>`).join(", ")}. Add the values privately in a client that supports custom headers.`;
  } else if (s.auth.type === "api_key") {
    const keyUrl = KEY_URL_RE.exec(s.auth.key_url)?.[1];
    intro = `You’ll need ${keyUrl ? `<a href="${esc(keyUrl)}" target="_blank" rel="noopener">an API key</a>` : "an API key"}. Enter it only in your client.`;
  } else if (s.auth.type === "local-app") {
    intro = "Start with the local app and its required integration.";
  } else if (!links) {
    intro = "This server needs manual setup. Follow the instructions for your system.";
  } else {
    intro = s.auth.type === "oauth" ? "Choose your app, then sign in when prompted." : "Choose the app where you want to use this server.";
  }
  return `<dialog class="connect-dialog" id="connect-dialog" aria-labelledby="connect-title" closedby="any">
    <form method="dialog"><button type="submit" aria-label="Close" class="connect-close">×</button></form>
    <h2 id="connect-title">Connect ${esc(s.name)}</h2>
    ${copy("assistant", "Set up with AI", "Copy prompt", prompt, "Paste the prompt into your coding assistant to set up and test the connection.")}
    <p class="connect-next" role="status"></p>
    <h3>${links ? "Or choose your app" : "Or set up manually"}</h3>
    <p>${intro}</p>
    ${links ? `<code class="connect-target">${esc(links.target)}</code>` : ""}
    ${links || guide ? `<div class="connect-options">
      ${links ? open("cursor", "Cursor", links.cursor) + open("vscode", "VS Code", links.vscode) : ""}
      ${cc && cc.includes(links.target) ? copy("claude_code", "Claude Code", "Copy command", cc, "Paste into your terminal and run it, then reopen Claude Code.") : ""}
      ${links ? copy("codex", "Codex", "Copy command", links.codex, "Paste into your terminal and run it, then reopen Codex.") : ""}
      ${links && s.install.remote_url ? copy("remote_url", "Claude Desktop", "Copy URL", s.install.remote_url, "In Claude, go to Settings → Connectors → Add custom connector and paste the URL.")
        : desktop ? copy("claude_desktop", "Claude Desktop", "Copy config", desktop, "Merge the entry into claude_desktop_config.json, then restart Claude Desktop.") : ""}
      ${!links && guide ? `<a class="connect-choice" data-client="guide" href="${esc(guide)}" target="_blank" rel="noopener">Project docs<span>Open guide ↗</span></a>` : ""}
    </div>` : ""}
    ${filmcraft ? "<p>Ask your assistant to inspect the demo timeline. Look for <strong>Main Edit · 642 frames</strong>.</p>" : ""}
    <a class="connect-more" href="${manual}">${filmcraft ? "Saved projects and live editing" : "Full setup instructions"} ↓</a>
  </dialog>`;
}
