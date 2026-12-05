// AI Council — Cloudflare Worker
// Holds your API keys and fans one question out to several AIs.
//
// Secrets (Settings → Variables and Secrets in the Cloudflare dashboard):
//   ANTHROPIC_API_KEY   – Claude          (console.anthropic.com)
//   OPENAI_API_KEY      – ChatGPT         (platform.openai.com)
//   PERPLEXITY_API_KEY  – Perplexity      (perplexity.ai/account/api)
//   META_API_KEY        – Muse Spark      (dev.meta.ai)
//   GEMINI_API_KEY      – Gemini          (aistudio.google.com)
//   COUNCIL_PASSCODE    – any phrase; the page must send it (stops strangers using your credits)
// Optional plain variables:
//   ALLOWED_ORIGINS     – e.g. https://jlabianca.github.io  (comma-separated, default *)
//   CLAUDE_MODEL, OPENAI_MODEL, META_MODEL, GEMINI_MODEL, PERPLEXITY_EFFORT, JUDGE_MODEL

const today = () =>
  new Date().toLocaleDateString("en-US", {
    weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone: "America/New_York",
  });

const MEMBER_PROMPT = () => `You are one member of the "AI Council": several different AI models answer the same question independently and the user compares the answers.
Today is ${today()} (US Eastern).
- Research with web search before answering; prefer the most recent information (today's injuries, lineups, lines, news).
- Give a direct answer first, then the key reasons and the specific numbers behind them.
- Say what could make the answer wrong.
- End with one line in exactly this form: **Bottom line:** <your answer in one sentence> — Confidence: <0-100>%
- For betting questions: no outcome is guaranteed; give the line/odds you found and where you found them.
- Keep it under 350 words. Use Markdown.`;

// Data handed over from another of Joe's tools (e.g. Gridiron Sim) rides along with the question.
function withContext(prompt, context, source) {
  if (!context) return prompt;
  return `${prompt}

--- Data from my own ${source || "model"} (attached by me; treat it as one input) ---
${context}
--- End of attached data ---
Check the attached numbers against current news, injuries and lines, and say clearly where you agree or disagree with them.`;
}

const JUDGE_PROMPT = `You chair the "AI Council". Several AI models answered the same question independently. Compare them for the user.
Your FIRST line must be exactly: AGREEMENT: <n>/<m> — <the consensus answer in under 12 words>
where m is how many members answered and n is how many of them back that consensus answer. Then a blank line, then Markdown with these sections:
### Consensus
What most members agree on (name who).
### Where they split
Real disagreements, and which side has the stronger evidence.
### Chair's verdict
One clear answer that synthesizes the council, with a confidence %.
### Check before acting
Facts that may be stale or that members contradicted each other on (e.g., odds, injury status).
Do not invent facts that no member stated. Under 300 words.`;

// ---------- helpers ----------
async function post(url, headers, body) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const raw = await r.text();
  let data = null;
  try { data = JSON.parse(raw); } catch { /* not JSON */ }
  if (!r.ok) {
    const e = data && data.error;
    const msg = (e && (e.message || e.type)) || (typeof e === "string" ? e : null) ||
      (data && (data.message || data.detail)) || raw.slice(0, 300);
    throw new Error(`${r.status} — ${typeof msg === "string" ? msg : JSON.stringify(msg)}`);
  }
  return data;
}

function dedupe(sources) {
  const seen = new Set();
  return sources.filter((s) => {
    if (!s.url || seen.has(s.url)) return false;
    seen.add(s.url);
    return true;
  }).slice(0, 12);
}

// OpenAI-style Responses API output (used by OpenAI, Meta, Perplexity Agent API)
function parseResponses(data) {
  let text = "";
  const sources = [];
  for (const item of data.output || []) {
    if (item.type === "message") {
      for (const c of item.content || []) {
        if (c.type === "output_text" && c.text) {
          text += c.text;
          for (const a of c.annotations || []) {
            if (a.url) sources.push({ title: a.title || a.url, url: a.url });
          }
        }
      }
    } else if (item.type === "search_results") {
      for (const r of item.results || []) {
        if (r.url) sources.push({ title: r.title || r.url, url: r.url });
      }
    }
  }
  if (!text && typeof data.output_text === "string") text = data.output_text;
  for (const c of data.citations || []) {
    if (typeof c === "string") sources.push({ title: c, url: c });
  }
  return { text: text.trim(), sources: dedupe(sources) };
}

// ---------- council members ----------
const PROVIDERS = {
  claude: {
    name: "Claude",
    keyName: "ANTHROPIC_API_KEY",
    async run(prompt, env) {
      const model = env.CLAUDE_MODEL || "claude-sonnet-5-5";
      const content = [];
      let data;
      // Server-side web search can pause long turns; continue up to 3 times.
      for (let i = 0; i < 4; i++) {
        const messages = [{ role: "user", content: prompt }];
        if (content.length) messages.push({ role: "assistant", content });
        data = await post(
          "https://api.anthropic.com/v1/messages",
          { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
          {
            model,
            max_tokens: 4000,
            system: MEMBER_PROMPT(),
            messages,
            tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 5 }],
          }
        );
        content.push(...(data.content || []));
        if (data.stop_reason !== "pause_turn") break;
      }
      let text = "";
      const cited = [];
      const found = [];
      for (const b of content) {
        if (b.type === "text") {
          text += b.text;
          for (const c of b.citations || []) if (c.url) cited.push({ title: c.title || c.url, url: c.url });
        } else if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
          for (const r of b.content) if (r.url) found.push({ title: r.title || r.url, url: r.url });
        }
      }
      return { text: text.trim(), sources: dedupe(cited.length ? cited : found), model };
    },
  },

  chatgpt: {
    name: "ChatGPT",
    keyName: "OPENAI_API_KEY",
    async run(prompt, env) {
      const model = env.OPENAI_MODEL || "gpt-6-astra";
      const data = await post(
        "https://api.openai.com/v1/responses",
        { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
        {
          model,
          input: [
            { role: "developer", content: MEMBER_PROMPT() },
            { role: "user", content: prompt },
          ],
          tools: [{ type: "web_search" }],
        }
      );
      return { ...parseResponses(data), model };
    },
  },

  perplexity: {
    name: "Perplexity",
    keyName: "PERPLEXITY_API_KEY",
    async run(prompt, env) {
      const effort = env.PERPLEXITY_EFFORT || "fast";
      const data = await post(
        "https://api.perplexity.ai/v1/agent",
        { Authorization: `Bearer ${env.PERPLEXITY_API_KEY}` },
        { effort, input: `${MEMBER_PROMPT()}\n\nQuestion: ${prompt}` }
      );
      return { ...parseResponses(data), model: `agent (${effort})` };
    },
  },

  gemini: {
    name: "Gemini",
    keyName: "GEMINI_API_KEY",
    async run(prompt, env) {
      const model = env.GEMINI_MODEL || "gemini-3.8-flash";
      const data = await post(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        { "x-goog-api-key": env.GEMINI_API_KEY },
        {
          systemInstruction: { parts: [{ text: MEMBER_PROMPT() }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          tools: [{ google_search: {} }],
        }
      );
      const cand = (data.candidates || [])[0] || {};
      const text = ((cand.content && cand.content.parts) || [])
        .filter((p) => p.text && !p.thought)
        .map((p) => p.text)
        .join("");
      const sources = ((cand.groundingMetadata && cand.groundingMetadata.groundingChunks) || [])
        .map((c) => c.web)
        .filter((w) => w && w.uri)
        .map((w) => ({ title: w.title || w.uri, url: w.uri }));
      if (!text && cand.finishReason) throw new Error(`No answer (finishReason: ${cand.finishReason})`);
      return { text: text.trim(), sources: dedupe(sources), model };
    },
  },

  muse: {
    name: "Muse",
    keyName: "META_API_KEY",
    async run(prompt, env) {
      // Muse is in preview and model access varies by account: on a 404, try older versions.
      const models = [...new Set([env.META_MODEL, "muse-spark-1.3", "muse-spark-1.2", "muse-spark-1.1"].filter(Boolean))];
      let lastErr;
      for (const model of models) {
        try {
          const data = await post(
            "https://api.meta.ai/v1/responses",
            { Authorization: `Bearer ${env.META_API_KEY}` },
            {
              model,
              input: `${MEMBER_PROMPT()}\n\nQuestion: ${prompt}`,
              tools: [{ type: "web_search" }],
            }
          );
          return { ...parseResponses(data), model };
        } catch (e) {
          lastErr = e;
          if (!String(e.message).startsWith("404")) throw e;
        }
      }
      throw new Error(`${lastErr.message} (tried ${models.join(", ")})`);
    },
  },
};

async function judge(prompt, answers, env) {
  const body = answers
    .map((a) => `## ${a.name}\n${String(a.text).slice(0, 6000)}`)
    .join("\n\n");
  const userMsg = `Question asked to the council:\n${prompt}\n\nTheir answers:\n\n${body}`;
  if (env.ANTHROPIC_API_KEY) {
    const model = env.JUDGE_MODEL || env.CLAUDE_MODEL || "claude-sonnet-5-5";
    const data = await post(
      "https://api.anthropic.com/v1/messages",
      { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      { model, max_tokens: 2000, system: JUDGE_PROMPT, messages: [{ role: "user", content: userMsg }] }
    );
    const text = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    return { text: text.trim(), model };
  }
  if (env.OPENAI_API_KEY) {
    const model = env.OPENAI_MODEL || "gpt-6-astra";
    const data = await post(
      "https://api.openai.com/v1/responses",
      { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
      { model, input: [{ role: "developer", content: JUDGE_PROMPT }, { role: "user", content: userMsg }] }
    );
    return { text: parseResponses(data).text, model };
  }
  throw new Error("The verdict needs a Claude or OpenAI key.");
}

// ---------- router ----------
export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "*").split(",").map((s) => s.trim()).filter(Boolean);
    const allowOrigin = allowed.includes("*") ? "*" : allowed.includes(origin) ? origin : allowed[0];
    const cors = {
      "Access-Control-Allow-Origin": allowOrigin,
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Council-Key",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };
    const json = (obj, status = 200) =>
      new Response(JSON.stringify(obj), { status, headers: { ...cors, "Content-Type": "application/json" } });

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const url = new URL(req.url);
    if (env.COUNCIL_PASSCODE && req.headers.get("X-Council-Key") !== env.COUNCIL_PASSCODE) {
      return json({ error: "Wrong or missing passcode" }, 401);
    }

    try {
      if (url.pathname === "/providers" && req.method === "GET") {
        const providers = {};
        for (const [id, p] of Object.entries(PROVIDERS)) providers[id] = { name: p.name, ready: !!env[p.keyName] };
        return json({ providers, judge: !!(env.ANTHROPIC_API_KEY || env.OPENAI_API_KEY), history: !!env.HISTORY });
      }

      if (url.pathname === "/ask" && req.method === "POST") {
        const { provider, prompt, context, source } = await req.json();
        const p = PROVIDERS[provider];
        if (!p) return json({ error: `Unknown member: ${provider}` }, 400);
        if (!prompt || typeof prompt !== "string" || prompt.length > 4000) {
          return json({ error: "Question must be 1–4000 characters" }, 400);
        }
        if (!env[p.keyName]) return json({ error: `No API key set for ${p.name} (${p.keyName})` }, 400);
        if (context && (typeof context !== "string" || context.length > 8000)) return json({ error: "Attached data is too long" }, 400);
        const t0 = Date.now();
        const result = await p.run(withContext(prompt, context, source), env);
        if (!result.text) throw new Error("Empty answer returned");
        return json({ ...result, ms: Date.now() - t0 });
      }

      if (url.pathname === "/judge" && req.method === "POST") {
        const { prompt, answers, context, source } = await req.json();
        if (!Array.isArray(answers) || answers.length < 2) return json({ error: "Need at least 2 answers" }, 400);
        const t0 = Date.now();
        const q = withContext(String(prompt || "").slice(0, 4000), typeof context === "string" ? context.slice(0, 8000) : "", source);
        const result = await judge(q, answers.slice(0, 8), env);
        return json({ ...result, ms: Date.now() - t0 });
      }

      // ----- saved runs (needs a KV namespace bound as HISTORY) -----
      if (url.pathname === "/history" || url.pathname.startsWith("/history/")) {
        if (!env.HISTORY) return json({ error: "History storage isn't set up (KV binding HISTORY)" }, 501);
        const id = decodeURIComponent(url.pathname.slice("/history/".length));
        if (url.pathname === "/history" && req.method === "GET") {
          const list = await env.HISTORY.list({ prefix: "run:", limit: 200 });
          return json({ items: list.keys.map((k) => ({ id: k.name, ...(k.metadata || {}) })) });
        }
        if (url.pathname === "/history" && req.method === "POST") {
          const run = await req.json();
          if (!run || !run.prompt || !Array.isArray(run.answers)) return json({ error: "Bad run" }, 400);
          const raw = JSON.stringify(run);
          if (raw.length > 2_000_000) return json({ error: "Run too large to save" }, 413);
          const savedAt = Date.now();
          // Inverted timestamp so KV's alphabetical listing is newest-first.
          const key = `run:${String(9_999_999_999_999 - savedAt).padStart(13, "0")}-${Math.random().toString(36).slice(2, 7)}`;
          const metadata = { prompt: String(run.prompt).slice(0, 300), savedAt, count: run.answers.length };
          await env.HISTORY.put(key, raw, { metadata });
          return json({ id: key, ...metadata });
        }
        if (id.startsWith("run:") && req.method === "GET") {
          const raw = await env.HISTORY.get(id);
          if (!raw) return json({ error: "Not found" }, 404);
          return json({ id, ...JSON.parse(raw) });
        }
        if (id.startsWith("run:") && req.method === "DELETE") {
          await env.HISTORY.delete(id);
          return json({ ok: true });
        }
      }

      return json({ error: "Not found" }, 404);
    } catch (e) {
      return json({ error: e && e.message ? e.message : String(e) }, 502);
    }
  },
};
