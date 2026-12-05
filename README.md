# AI Council

Type one question and Claude, ChatGPT, Perplexity, Gemini and Muse each search the web and answer it at the same time. Their answers show up side by side, and an optional **Chair's Verdict** compares them.

https://jlabianca.github.io/ai-council/

```
index.html  →  your Cloudflare Worker (holds the API keys)  →  Claude / ChatGPT / Perplexity / Gemini / Muse
```

The keys live only in the Worker. The page never sees them, so it's safe to host the page publicly on GitHub Pages.

---

## 1. Get API keys (you can skip any AI you don't want)

| AI | Where | Secret name |
|---|---|---|
| Claude | console.anthropic.com → API Keys | `ANTHROPIC_API_KEY` |
| ChatGPT | platform.openai.com → API keys | `OPENAI_API_KEY` |
| Perplexity | perplexity.ai → Settings → API | `PERPLEXITY_API_KEY` |
| Gemini | aistudio.google.com → Get API key (has a free tier) | `GEMINI_API_KEY` |
| Muse (Meta) | dev.meta.ai → API keys (US public preview, $20 starter credit) | `META_API_KEY` |

Each provider bills separately and needs a few dollars of credit loaded. A Search typically costs a few cents per AI.
An AI with no key just shows as crossed out on the page.

## 2. Deploy the Worker (free Cloudflare account)

1. Go to dash.cloudflare.com → **Workers & Pages** → **Create** → **Create Worker**, name it `ai-council`, then **Deploy**.
2. Click **Edit code**, delete the sample, paste all of `worker.js`, and **Deploy**.
3. Go to the Worker → **Settings** → **Variables and Secrets** and add each key as type **Secret**:
   - the API keys from step 1
   - `COUNCIL_PASSCODE`: any phrase you choose. This stops strangers from spending your credits.
4. Optional (type **Text**): `ALLOWED_ORIGINS` = `https://jlabianca.github.io` so only your page can call it.
5. Copy the Worker URL, e.g. `https://ai-council.<you>.workers.dev`.

(CLI alternative: `npm i -g wrangler`, `wrangler deploy`, then `wrangler secret put ANTHROPIC_API_KEY` and so on.)

## 3. Host the page

Put `index.html` in a new GitHub repo (e.g. `ai-council`) and turn on **Settings → Pages → Deploy from branch → main**. It works the same way as your sims.
You can also just open the file in a browser.

## 4. First run

Open the page → tap the ⚙️ gear → paste your Worker URL and passcode → **Test**. It shows which AIs are ready. Then ask away.

---

## Saved runs (History)

After a search, tap **Save this run**. The clock icon (top right) opens your saved runs; tap one to reopen it, ✕ to delete it.

To share saved runs between your phone and computer, give the Worker a KV store once:

```
npx wrangler kv namespace create HISTORY
```

Copy the `id` it prints into `wrangler.toml`:

```
[[kv_namespaces]]
binding = "HISTORY"
id = "<the id it printed>"
```

Then run `npx wrangler deploy`. Without this, runs are saved in each browser only.

## Changing models

Add these as **Text** variables on the Worker. No code changes needed.

| Variable | Default |
|---|---|
| `CLAUDE_MODEL` | `claude-sonnet-5-5` (use `claude-opus-5-5` for max quality) |
| `OPENAI_MODEL` | `gpt-6-astra` |
| `META_MODEL` | `muse-spark-1.3` |
| `GEMINI_MODEL` | `gemini-3.8-flash` |
| `PERPLEXITY_EFFORT` | `fast` (Perplexity Agent API preset) |
| `JUDGE_MODEL` | same as Claude |

If a card shows an error like `400 — invalid model`, the provider has renamed that model. Set the variable to the current name from their docs.

## Why there's no Copilot

Microsoft's Copilot Chat API only works with a business Microsoft 365 Copilot license. Consumer Copilot runs on OpenAI models, so the ChatGPT seat covers it.

## Adding another AI later

In `worker.js`, add an entry to `PROVIDERS` with a `run(prompt, env)` that returns `{ text, sources, model }`. Then add a line to the `MEMBERS` list in `index.html`. Any provider that speaks the OpenAI "Responses" format can copy the `muse` entry and change the URL.
