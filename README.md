# Medley Content Extraction — Workshop Venture Partners Submission

Chrome extension + FastAPI backend that extracts page content and user selections across educational websites. Demonstrates DOM extraction, Google Docs API integration, and screenshot/OCR — structured to scale to hundreds of domains via remote-configured site rules.

Watch a video demo here: https://www.loom.com/share/df0acb896e244426bbd94fd655ec3ded
---

## Quick start

### Backend (FastAPI)
```bash
cd backend
pip install -r requirements.txt
cp .env.example .env   # add your ANTHROPIC_API_KEY (and optionally OPENAI_API_KEY)
uvicorn main:app --reload
```

### Extension (Chrome MV3)
1. Open `chrome://extensions`, enable Developer Mode
2. **Load unpacked** → select the `extension/` folder
3. Navigate to any supported site and select text — a translate bubble appears

---

## Architecture

Every domain maps to an extraction **method** via `/config`. The extension fetches config every ~5 minutes and caches it in `chrome.storage.local`, so most coverage fixes ship as config changes — no extension re-download required.

| Path | What it does | When it's used |
|------|--------------|----------------|
| DOM | `window.getSelection()` + nearest block context | Most sites (default) |
| Screenshot → OCR | Viewport capture → vision model → text | Canvas/interactive/locked-down UIs |
| Google Docs enrichment | Selection via iframe/clipboard + scoped Docs API context | `docs.google.com` |

```
┌─────────────────────────────────────────────────────────┐
│  Chrome Extension                                       │
│  ┌──────────┐   ┌──────────┐   ┌──────────────────┐   │
│  │ dom.js   │   │ docs.js  │   │ background.js    │   │
│  │ (select) │   │ (Docs    │   │ (config, screen- │   │
│  │          │   │  iframe) │   │  shot, routing)  │   │
│  └────┬─────┘   └────┬─────┘   └───────┬──────────┘   │
│       └──────────────┴──────────────────┘               │
│                      │ POST                             │
└──────────────────────┼──────────────────────────────────┘
                       ▼
┌──────────────────────────────────────────────────────────┐
│  FastAPI Backend                                         │
│  /config ─── domain → method routing                     │
│  /translate ─ LLM translation (cached)                   │
│  /extract ── OCR via Claude/GPT vision                   │
│  /analytics ─ telemetry → JSONL                          │
│  cache.py ── Redis or in-memory                          │
└──────────────────────────────────────────────────────────┘
```

---

## Assignment responses

### 1. Extraction methods for each sample site

Every extraction path returns `{ word, context }` where `context` is a bounded paragraph-sized snippet — keeping downstream LLM token costs predictable.

| Site | Path | Quality | Latency | Cost | Notes |
|------|------|---------|---------|------|-------|
| Time for Kids | DOM | High | <50ms | Free | Standard `<article>` markup; works out of the box |
| KidsHealth | DOM | High | <50ms | Free | Article container; filter print/sidebar duplicates |
| Wayground / Quizizz | Screenshot → OCR | Variable | 1–3s | ~$0.01/call | Canvas-rendered; `getSelection()` returns nothing useful |
| Boom Cards | Screenshot → OCR | Variable | 1–3s | ~$0.01/call | Canvas-heavy; same OCR path as Wayground |
| Snorkl | Screenshot → OCR | Variable | 1–3s | ~$0.01/call | App-shell pattern; optionally DOM for prompt panel |
| Google Docs | Docs API enrichment | Highest | 200–500ms | Free (quota) | Canvas in nested iframes; selection via iframe APIs / clipboard fallback; `buildScopedContext()` caps context to ~1200 chars |

**Why not just OCR everything?** DOM extraction is instant and free. OCR costs ~$0.01/call and adds 1–3s of latency — for a tool students use dozens of times per session, that compounds fast. The routing exists to keep OCR as the exception: the majority of educational sites serve real text in the DOM.

---

### 2. Designing for hundreds of sites

**Rules as data.** Ship a stable runtime (generic DOM engine, Docs enrichment, OCR path). Represent site differences as declarative config — `{ domain → method, selectors, flags }` — so coverage fixes don't require a new extension build. The extension already fetches remote config; at scale this becomes a signed payload with ETags, staged rollouts, and per-domain kill-switches.

**Telemetry-driven triage.** Every extraction logs domain, method, success/failure, latency, and cache hit/miss. Weekly operating rhythm: query for high-usage × high-failure domains → classify method → fix config or write adapter → add golden-page test → ship.

**Eval framework.** Maintain golden pages (saved snapshots or live URLs) for top domains. Run extraction in CI via Playwright, score with a lightweight rubric (completeness, noise, accuracy, latency). This makes it safe to swap providers or refactor without silent regressions.

**Cost control.** DOM handles the majority of sites for free. Control OCR/LLM spend via aggressive caching, bounded context windows (paragraph snippets, not full pages), and cheap-model defaults (Haiku for translation). Scoped payloads — the extension sends minimum text needed, never raw page content.

**Team.** Two pods of 2–4 engineers: *Extraction Platform* (core engine, config system, telemetry, eval, cost controls, coverage oncall) and *Integrations* (domain onboarding, site-specific adapters, partner API integrations).

| Metric | DOM | Docs API | OCR |
|--------|-----|---------|-----|
| Success rate | ≥ 98% | ≥ 95% | ≥ 90% |
| Latency (p95) | < 100ms | < 500ms | < 3s |
| Cost per extraction | ~$0 | ~$0 | < $0.02 |
