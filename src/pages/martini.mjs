import { esc, layout } from "./_shared.mjs";
import { codeBlock } from "./server.mjs";
import { martiniSetup } from "../../packages/mcp-server/core.mjs";

// ------------------------------------------------------------ martini runbook
// The dedicated setup guide is linked from the listing and shares its shell steps
// with the explicitly requested get_martini_setup tool.
const shellSetup = martiniSetup({ has_shell: true });

export const MARTINI_RUNBOOK_PATH = "/martini/connect/";
export const MARTINI_RUNBOOK_MD = "/martini/connect.md";
export const CHECKED_ON = shellSetup.checked;


const MCP_URL = "https://www.martini.film/mcp";
const CLAUDE_CODE_CMD = `claude mcp add --transport http --scope user martini ${MCP_URL}`;

// Account and project steps from the published setup guide.
export const ONBOARDING_STATES = [
  {
    state: "needs_account",
    actor: "human",
    next_action: "Create a Martini account at https://www.martini.film/bar (no invite code). The Free plan is enough to connect.",
    completion_check: "The human confirms they can sign in at https://www.martini.film.",
    expiry: "None.",
    recovery: "Not applicable; the account either exists or it does not.",
  },
  {
    state: "needs_authorization",
    actor: "agent, then human",
    next_action: "Shell: run `martini login --no-wait --no-browser`, relay the printed verificationUrl and code to the human, then run `martini login` again once they approve. No shell: add a custom connector for https://www.martini.film/mcp and let the human complete the OAuth 2.1 browser sign-in once.",
    completion_check: "`martini whoami` prints the account, or the MCP connector lists tools instead of answering 401.",
    expiry: "Device code: 600 seconds (expiresInSeconds in the login JSON). CLI key: 90 days per device. Connector session: until the server answers 401 again.",
    recovery: "Run `martini login --no-wait --no-browser` again for a fresh code; reconnect the connector and sign in again.",
  },
  {
    state: "needs_project",
    actor: "agent, with one decision from the human",
    next_action: "Ask whether the work is confidential. Confirm visibility and workspace before choosing a project. For new confidential work, request private visibility and stop if refused.",
    completion_check: "`create_project` returned a project, or `martini use` accepted the name.",
    expiry: "None.",
    recovery: "If private is refused, the plan does not allow it: stop and tell the human instead of creating a public project with their material.",
  },
  {
    state: "ready",
    actor: "agent",
    next_action: "create_canvas, get_balance, create_nodes, generate_nodes without batchApproval (quote), show the plan and total to the human, generate_nodes with batchApproval and the returned planHash, wait_for_jobs.",
    completion_check: "wait_for_jobs reports the jobs finished; the human can see the shots on the canvas.",
    expiry: "Falls back to needs_authorization when the CLI key or connector session lapses (401).",
    recovery: "Re-call wait_for_jobs while it returns timedOut; re-quote if the server rejects a stale planHash.",
  },
];

const SHELL_STEPS = shellSetup.agent_steps.map(({ run, expect, then }) => ({
  cmd: run,
  prints: /^step /.test(then) ? expect : `${expect.replace(/\.$/, "")}. ${then}`,
}));

const NO_SHELL_STEPS = [
  { client: "Claude Desktop, claude.ai", how: `Add a custom connector with the URL ${MCP_URL} (Streamable HTTP). The human completes the OAuth 2.1 sign-in in the browser once.` },
  { client: "Claude Code (when you prefer MCP to the CLI)", how: `\`${CLAUDE_CODE_CMD}\`, then the same one-time browser sign-in.` },
  { client: "ChatGPT, Codex, Cursor, Gemini CLI, OpenClaw, Hermes", how: "Per-client setup pages under https://www.martini.film/docs/mcp. Same endpoint, same sign-in." },
  { client: "Any client", how: "Use https://www.martini.film/mcp for all tools. The narrower https://www.martini.film/mcp-core omits direct generation. After sign-in, check get_models before choosing a project." },
];

const FIRST_CALLS = [
  ["create_project", 'Pass visibility: "private" for confidential work (paid plan). The default is a personal project with link sharing on.'],
  ["create_canvas", "The surface the human will see the shots on."],
  ["get_balance", "What the workspace can spend before you plan anything."],
  ["create_nodes", "Drafts only. Nothing is generated yet."],
  ["generate_nodes (no batchApproval)", "Returns a server-computed olive estimate and a planHash. Generates nothing."],
  ["show the plan and the total to the human", "Wait for a yes. Generations spend credits and cannot be undone."],
  ["generate_nodes (batchApproval + the returned planHash)", "Generation starts."],
  ["wait_for_jobs (timeoutSeconds 45)", "Call it again while the result says timedOut."],
];

const COSTS = [
  ["Billing owner", "The workspace. Generations bill to its own fal key when one is set, otherwise to olives (Martini credits)."],
  ["Unit", "Olives for the quote and the balance; fal's own prices when a fal key is set. On fal-key plans a few things still cost olives: models not on fal, set shots, voice creation, chat and agent work."],
  ["Funding prerequisites", "A fal key on the workspace, or an olive balance. Check with get_balance before planning; do not assume a new Free account can spend anything."],
  ["Quote availability", "generate_nodes without batchApproval returns a server-computed estimate for exactly the nodes you pass. Public list prices (GET https://api.martini.film/v1/models) are not an account quote."],
  ["Private projects", "Check the current plan and project visibility before uploading confidential work. Personal projects default to link editing."],
  ["Generation API", "Comes with fal-key plans; on request for olive plans. MCP and the CLI work on every plan."],
  ["Source", `https://www.martini.film/pricing and https://www.martini.film/llms.txt, checked ${CHECKED_ON}. Check the current rates before approving spend.`],
];

const WRONG_TOOL = [
  "One throwaway clip nobody will review. Call a model directly; a studio is overhead here. (Martini's own words.)",
  "Live or real-time video. Martini generates and cuts; it does not stream. (Martini's own words.)",
  "Editing camera footage with no generated shots. Use an edit bay from /categories/editing-post/ instead. (Martini's own words.)",
  "Private client work in a workspace without private projects.",
];

const LINKS = [
  ["Tool manifest, no account", "https://api.martini.film/v1/tools"],
  ["Model catalogue with list prices, no account", "https://api.martini.film/v1/models"],
  ["MCP setup per client", "https://www.martini.film/docs/mcp"],
  ["CLI docs", "https://www.martini.film/docs/cli"],
  ["API docs", "https://www.martini.film/docs/api"],
  ["Martini for agents", "https://www.martini.film/agents"],
  ["Martini llms.txt", "https://www.martini.film/llms.txt"],
  ["Plans", "https://www.martini.film/pricing"],
];

// One object the HTML, the markdown and (via the meta-MCP) `get_martini_setup` can share.
const martiniRunbook = () => ({
  checked: CHECKED_ON,
  mcp_url: MCP_URL,
  claude_code: CLAUDE_CODE_CMD,
  no_account: [
    { url: "https://api.martini.film/v1/tools", what: "public tool schemas. The installed CLI and signed-in workspace can have different tool lists" },
    { url: "https://api.martini.film/v1/models", what: "the model catalogue with public list prices, which are not an account quote" },
  ],
  states: ONBOARDING_STATES,
  shell: SHELL_STEPS,
  no_shell: NO_SHELL_STEPS,
  first_calls: FIRST_CALLS,
  cli_generate: "martini generate_nodes --node-ids <id…> --approve --max-olives <n> --wait",
  costs: COSTS,
  wrong_tool: WRONG_TOOL,
  links: LINKS,
});

const FRAMING = (ctx) =>
  `${ctx.site.sponsor.name} and mcp.film share a team. On ${CHECKED_ON} we tested the CLI install, a device login request and signed-in model queries using an existing login. The hosted client reached the OAuth challenge. A fresh authorization, project changes and paid generation were outside the test.`;

const HUMAN_STEPS = [
  ["Sign in or create an account", "MCP and CLI access are available on every plan."],
  ["Approve the sign-in once", "Either the CLI device code at https://martini.film/cli/auth (the agent relays the code) or the OAuth 2.1 browser sign-in when the MCP connector first connects."],
  ["Check the workspace before production", "Confirm privacy and billing before creating a project or requesting generation. You can check the connection without either."],
  ["For generation only", "Run get_balance and check which operations bill the workspace or its connected fal account before approving a quote."],
];

export const renderMartiniConnect = (ctx) => {
  const rb = martiniRunbook();
  const statesJson = JSON.stringify({ checked: rb.checked, states: rb.states }, null, 2);
  const body = `
<section class="page-head">
  <p class="crumbs"><a href="/">mcp.film</a> / <a href="/mcps/martini/">Martini</a> / <span>Connect</span></p>
  <h1>Connect a user to Martini</h1>
  <p class="hero-sub">Choose the CLI or a hosted connector. Confirm access with a read-only request before opening a project. <a href="${esc(MARTINI_RUNBOOK_MD)}">Markdown</a> · <code>get_martini_setup</code></p>
</section>

<section class="server-main agents-doc martini-runbook">
  <p>${esc(FRAMING(ctx))} <a href="/about/">Ownership disclosure</a>.</p>

  <h2>What you can check before anyone signs up</h2>
  <ul class="agents-list">
    ${rb.no_account.map((n) => `<li><code class="mono">GET ${esc(n.url)}</code> — ${esc(n.what)}.</li>`).join("\n    ")}
  </ul>
  <p>Both answer without a key. Use them to confirm a tool or model exists before you ask a person to do anything.</p>

  <h2>Human steps</h2>
  <ol class="agents-list runbook-steps">
    ${HUMAN_STEPS.map(([title, detail]) => `<li><strong>${esc(title)}.</strong> ${esc(detail)}</li>`).join("\n    ")}
  </ol>

  <h2>Agent with a shell (Claude Code, Codex, Cursor, Gemini CLI)</h2>
  <p>Run the steps separately. Stop after the model check to verify access. Project selection and <code>martini init --write</code> are optional. The latter changes repository files, including agent instructions and .gitignore.</p>
  ${codeBlock("Install CLI · Node 20.10 or later", SHELL_STEPS[0].cmd, "sh", { "copy-kind": "connect", "copy-method": "runbook:cli", "copy-slug": "martini" })}
  <ol class="agents-list runbook-steps">
    ${SHELL_STEPS.map((s) => `<li><code class="mono">${esc(s.cmd)}</code> — ${esc(s.prints)}</li>`).join("\n    ")}
  </ol>
  <p><code class="mono">martini connect</code> writes an app key into <code class="mono">.env.local</code> for application code that talks to the Generation API; it is not part of the agent sign-in.</p>

  <h2>Agent without a shell (Claude Desktop, claude.ai, ChatGPT)</h2>
  <ul class="agents-list">
    ${NO_SHELL_STEPS.map((s) => `<li><strong>${esc(s.client)}:</strong> ${esc(s.how).replace(/`([^`]+)`/g, '<code class="mono">$1</code>')}</li>`).join("\n    ")}
  </ul>

  <h2>Onboarding state</h2>
  <p>Check which steps apply. The setup tool also flags billing requirements for private or paid work.</p>
  <div class="runbook-states">
    ${ONBOARDING_STATES.map((s) => `
    <article class="runbook-state">
      <h3><code class="mono">${esc(s.state)}</code></h3>
      <dl>
        <dt>Actor</dt><dd>${esc(s.actor)}</dd>
        <dt>Next action</dt><dd>${esc(s.next_action).replace(/`([^`]+)`/g, '<code class="mono">$1</code>')}</dd>
        <dt>Done when</dt><dd>${esc(s.completion_check).replace(/`([^`]+)`/g, '<code class="mono">$1</code>')}</dd>
        <dt>Expiry</dt><dd>${esc(s.expiry)}</dd>
        <dt>Recovery</dt><dd>${esc(s.recovery).replace(/`([^`]+)`/g, '<code class="mono">$1</code>')}</dd>
      </dl>
    </article>`).join("")}
  </div>
  ${codeBlock("Onboarding states (JSON)", statesJson, "json")}

  <h2>First calls</h2>
  <p>For a connection test, stop after get_models returns. Start the following sequence only for a requested generation. Ask for a quote before approving any spend.</p>
  <ol class="agents-list runbook-steps">
    ${FIRST_CALLS.map(([call, note]) => `<li><code class="mono">${esc(call)}</code> — ${esc(note)}</li>`).join("\n    ")}
  </ol>
  <p>After approval, substitute the node IDs and spending cap in this template.</p>
  <pre class="mono" tabindex="0"><code>${esc(rb.cli_generate)}</code></pre>
  <p>The CLI refuses a quote above <code class="mono">--max-olives</code>. <code class="mono">create_nodes_and_generate</code> is a single-approval shortcut with no quote step; use it only when the human has already accepted the spend.</p>

  <h2>What it costs</h2>
  <table class="pulse-table runbook-costs">
    <tbody>
      ${COSTS.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("\n      ")}
    </tbody>
  </table>

  <h2>When Martini is the wrong tool</h2>
  <ul class="agents-list">
    ${WRONG_TOOL.map((w) => `<li>${esc(w)}</li>`).join("\n    ")}
  </ul>
  <p>For other workflows, use the <a href="/router/">brief router</a>.</p>

  <h2>Privacy</h2>
  <p><code class="mono">create_project</code> makes a personal project with link sharing on by default: anyone with the link can edit. Pass <code class="mono">visibility: "private"</code> for confidential work (paid plan) and tell the user which one you created. Free-plan projects are public.</p>

  <h2>Links</h2>
  <ul class="agents-list">
    ${LINKS.map(([label, url]) => `<li>${esc(label)}: <a href="${esc(url)}" rel="noopener">${esc(url)}</a></li>`).join("\n    ")}
    <li>Listing with caveats: <a href="/mcps/martini/">/mcps/martini/</a></li>
  </ul>
</section>`;

  return layout(ctx, {
    title: "Connect a user to Martini — agent runbook | mcp.film",
    description: "How an agent gets its user connected to Martini with the fewest human steps: CLI device code or MCP OAuth, onboarding states, the quote-first generation contract, costs, and when Martini is the wrong tool.",
    path: MARTINI_RUNBOOK_PATH,
    page: "martini-connect",
    md: MARTINI_RUNBOOK_MD,
    body,
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "HowTo",
        name: "Connect a user to Martini from an AI agent",
        url: ctx.site.url + MARTINI_RUNBOOK_PATH,
        dateModified: CHECKED_ON,
        step: HUMAN_STEPS.map(([name, text], i) => ({ "@type": "HowToStep", position: i + 1, name, text })),
      },
    ],
  });
};

export const renderMartiniConnectMd = (ctx) => {
  const rb = martiniRunbook();
  const lines = [
    "# Connect a user to Martini (agent runbook)",
    "",
    `> ${FRAMING(ctx)}`,
    "",
    `Checked: ${CHECKED_ON}. HTML: ${ctx.site.url}${MARTINI_RUNBOOK_PATH}. Meta-MCP tool: get_martini_setup. Ownership disclosure: ${ctx.site.url}/about/`,
    "",
    "## What you can check before anyone signs up",
    "",
    ...rb.no_account.map((n) => `- GET ${n.url} — ${n.what}.`),
    "",
    "Both answer without a key.",
    "",
    "## Human steps",
    "",
    ...HUMAN_STEPS.map(([title, detail], i) => `${i + 1}. ${title}. ${detail}`),
    "",
    "## Agent with a shell (Claude Code, Codex, Cursor, Gemini CLI)",
    "",
    "Run the steps separately. Stop after the model check to verify access. Project selection is optional. The separate martini init --write command changes repository files including agent instructions and .gitignore.",
    "",
    ...SHELL_STEPS.map((s) => `- \`${s.cmd}\` — ${s.prints}`),
    "",
    "`martini connect` writes an app key into .env.local for application code that talks to the Generation API; it is not part of the agent sign-in.",
    "",
    "## Agent without a shell (Claude Desktop, claude.ai, ChatGPT)",
    "",
    ...NO_SHELL_STEPS.map((s) => `- ${s.client}: ${s.how}`),
    "",
    "## Onboarding state",
    "",
    "Report the state by name so the human knows what is being asked of them.",
    "",
    "```json",
    JSON.stringify({ checked: rb.checked, states: rb.states }, null, 2),
    "```",
    "",
    "## First calls",
    "",
    "For a connection test, stop after get_models returns. Start the following sequence only for a requested generation. Ask for a quote before approving any spend.",
    "",
    ...FIRST_CALLS.map(([call, note], i) => `${i + 1}. ${call} — ${note}`),
    "",
    "After approval, substitute the node IDs and spending cap in this template.",
    "",
    "```text",
    rb.cli_generate,
    "```",
    "",
    "The CLI refuses a quote above --max-olives. create_nodes_and_generate is a single-approval shortcut with no quote step; use it only when the human has already accepted the spend.",
    "",
    "## What it costs",
    "",
    ...COSTS.map(([k, v]) => `- ${k}: ${v}`),
    "",
    "## When Martini is the wrong tool",
    "",
    ...WRONG_TOOL.map((w) => `- ${w}`),
    "",
    `If the brief is one of these, say so and route elsewhere: ${ctx.site.url}/router.md ranks on fit.`,
    "",
    "## Privacy",
    "",
    'create_project makes a personal project with link sharing on by default: anyone with the link can edit. Pass visibility: "private" for confidential work (paid plan) and tell the user which one you created. Free-plan projects are public.',
    "",
    "## Links",
    "",
    ...LINKS.map(([label, url]) => `- ${label}: ${url}`),
    `- Listing with caveats: ${ctx.site.url}/mcps/martini.md`,
  ];
  return lines.join("\n") + "\n";
};
