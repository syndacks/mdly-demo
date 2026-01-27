# Medley Content Extraction — Workshop Venture Partners Submission

A working Chrome extension + FastAPI backend that extracts page content and user selections across educational websites. This repo demonstrates the technical approach described in the assignment responses below (including DOM extraction, Google Docs API integration, and screenshot/OCR) and is structured to scale to hundreds of domains via remote-configured site rules.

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

### Coverage ladder

Every domain maps to a tier. The system tries the cheapest tier that works and escalates only when necessary.

| Tier | Technique | When to use | Quality | Cost |
|------|-----------|-------------|---------|------|
| 0 | Generic DOM extraction | Articles, text-heavy pages | High | ~$0 |
| 1 | Hardened DOM | SPAs, iframes, hidden duplicates | High | ~$0 |
| 2 | Site adapter (code) | Complex layouts that need custom selectors | High | ~$0 |
| 3 | API adapter | Google Docs, platforms with APIs | Highest | Medium (quota) |
| 4 | Screenshot → OCR | Canvas/interactive content | Variable | Highest |

### Data flow

```
┌─────────────────────────────────────────────────────────┐
│  Chrome Extension                                       │
│                                                         │
│  ┌──────────┐   ┌──────────┐   ┌──────────────────┐   │
│  │ dom.js   │   │ docs.js  │   │ background.js    │   │
│  │ (select) │   │ (Docs    │   │ (config, screen- │   │
│  │          │   │  iframe) │   │  shot, routing)  │   │
│  └────┬─────┘   └────┬─────┘   └───────┬──────────┘   │
│       │              │                  │               │
│       └──────────────┴──────────────────┘               │
│                      │ POST                             │
└──────────────────────┼──────────────────────────────────┘
                       ▼
┌──────────────────────────────────────────────────────────┐
│  FastAPI Backend                                         │
│                                                          │
│  /config ─── config.py (domain → method routing)         │
│  /translate ─ translate.py (cheap LLM, cached)           │
│  /extract ── extractors/vision.py (OCR via Claude/GPT)   │
│              extractors/google_docs.py (Docs API)        │
│  /analytics ─ analytics.py (telemetry → JSONL)           │
│                                                          │
│  cache.py (Redis or in-memory; avoids repeated LLM $)    │
└──────────────────────────────────────────────────────────┘
```

### Key files

| Area | File | Role |
|------|------|------|
| Extension | `extension/content/dom.js` | Generic DOM selection → block-level context |
| Extension | `extension/content/docs.js` | Google Docs iframe-aware adapter + clipboard fallback |
| Extension | `extension/content/shared.js` | UI bubble, dictionary card, shared helpers |
| Extension | `extension/background.js` | Service worker: config fetch, screenshot capture, backend calls |
| Extension | `extension/google-docs-api.js` | Docs API client with scoped context builder |
| Backend | `backend/main.py` | API routes |
| Backend | `backend/config.py` | Per-domain method routing |
| Backend | `backend/extractors/vision.py` | Screenshot → OCR (Claude or OpenAI vision) |
| Backend | `backend/cache.py` | Result + translation cache (Redis or in-memory) |
| Backend | `backend/translate.py` | Translation via LLM (cheap model default) |
| Tests | `tests/test_extraction.py` | Playwright regression + config validation |

### Remote config (update coverage without reinstalling)

The extension fetches `GET /config` every ~5 minutes and caches the result in `chrome.storage.local`. Most coverage fixes ship as config changes — no extension re-download required.

Production shape: signed JSON payload, ETags, per-domain kill-switches, staged rollout, and "data-only" rules (no remote code execution) to stay within store policy.

---

## Assignment responses

### 1. Extraction methods for each sample site

**Target contract**: every extraction path returns `{ word, context }` where `context` is a bounded paragraph-sized snippet — keeping downstream LLM token costs predictable regardless of the source.

#### Summary

| Site | Tier | Method | Full text | Selection + context | Quality | Latency | Cost |
|------|------|--------|-----------|---------------------|---------|---------|------|
| Time for Kids | 0 | DOM | Readability / `<article>` selectors | `getSelection()` → nearest block | High | <50ms | Free |
| KidsHealth | 0–1 | DOM (hardened) | Article container; ignore print/sidebar duplicates | Same; filter hidden nodes | High | <50ms | Free |
| Wayground / Quizizz | 4 | Screenshot → OCR | Viewport capture → vision LLM | OCR text; "tap a word" in context panel | Variable | 1–3s | ~$0.01/call |
| Boom Cards | 4 | Screenshot → OCR | Viewport capture (canvas-heavy) | Same as Wayground | Variable | 1–3s | ~$0.01/call |
| Snorkl | 4 | Screenshot → OCR | Viewport capture; optionally DOM for prompt panel | OCR text | Variable | 1–3s | ~$0.01/call |
| Google Docs | 3 | API adapter | Docs API (full doc, truncated) | Selection via iframe APIs / clipboard; Docs API returns scoped paragraph snippets | Highest | 200–500ms | Free (quota) |

#### Shared mechanics (used across all sites)

- **Selection**: `window.getSelection()` → normalized string. Implemented in `extension/content/dom.js` and `extension/content/docs.js`.
- **Paragraph context**: walk up to the nearest block-level ancestor and take its `textContent`. Implemented as `MDLY.findParentBlock` in `extension/content/shared.js`.
- **Sentence extraction**: split paragraph text on sentence boundaries, return the one containing the selection. Straightforward next refinement on top of the existing block-context logic.
- **Full/main text**: Readability-style heuristics or explicit `<article>` / main-content selectors; cap length before sending anywhere. Pattern shown in `tests/test_extraction.py`.

#### Site-specific notes

**Time for Kids / KidsHealth** — Cleanest path. Standard article markup means generic DOM extraction works out of the box. KidsHealth occasionally duplicates content for print stylesheets; the hardened path filters by visibility.

**Wayground, Boom Cards, Snorkl** — These platforms render content via canvas or app-shell patterns where `getSelection()` returns nothing useful. Screenshot → OCR is the necessary fallback. The key mitigations are: (1) cache aggressively (`backend/cache.py`), (2) crop/downscale before sending to the vision model, and (3) surface OCR results in a clickable context panel so the user can select individual words without re-running OCR.

**Google Docs** — The hardest case. Modern Docs renders via canvas inside nested iframes, so DOM text extraction is unreliable. This repo uses a layered strategy: get the user's exact selection via iframe selection APIs (with clipboard as fallback), then enrich with scoped paragraph context from the Docs API. `buildScopedContext()` in `extension/google-docs-api.js` intentionally caps the returned context to ~1200 characters so downstream LLM calls don't inherit full-document token cost.

#### Why not just OCR everything?

OCR via a vision LLM costs roughly $0.01 per call and adds 1–3 seconds of latency. For a tool students use dozens of times per session, that compounds fast — both in dollars and in perceived sluggishness. DOM extraction is instant and free. The coverage ladder exists to keep OCR as the exception, not the default: the majority of educational sites serve real text in the DOM, so the system should use it.

---

### 2. Designing for hundreds of sites

#### Technical approach

**Coverage ladder + rules as data.** Ship a stable adapter runtime in the extension (generic DOM engine, Docs adapter, OCR path). Represent most site differences as declarative config — `{ domain → method, selectors, flags }` — so coverage fixes don't require a new extension build. Reserve code adapters for the small set of sites that can't be expressed declaratively; gate them behind remote flags.

**Remote config without extension re-download.** The extension already fetches `GET /config` every ~5 minutes. At scale this becomes a signed config payload with ETags, staged rollouts, and per-domain kill-switches. This lets the team patch coverage in minutes, not weeks (the typical extension store review cycle).

**Telemetry as the operating rhythm.** Every extraction logs domain, method, success/failure, latency, and cache hit/miss (`backend/main.py` → `POST /analytics`). The weekly operating rhythm:

1. **Triage**: query telemetry for domains with high usage × high failure rate.
2. **Classify**: determine the right tier (DOM fix? new selector? OCR needed?).
3. **Fix**: update config or write a minimal adapter.
4. **Validate**: add a golden-page test; run the eval suite.
5. **Ship**: push config update (minutes) or extension update (days).

This loop means coverage improves continuously and the highest-impact gaps get fixed first.

**Eval framework as the safety net.** Maintain "golden pages" (saved snapshots or live URLs) for the top domains. Run extraction in CI via Playwright (`tests/test_extraction.py` is the starting point). Score outputs with a lightweight rubric: main-text completeness, noise ratio, selection accuracy, context correctness, and latency budgets. This makes it safe to swap OCR providers, update LLM models, or refactor extraction logic without silent regressions.

**Cost model.** DOM extraction is free and handles the majority of sites. OCR and large-context LLM calls are the expensive exceptions. Control spend via: aggressive caching (`backend/cache.py`), bounded context windows (paragraph snippets, not full pages), and cheap-model defaults for routine work like translation (`backend/translate.py` uses Haiku by default). Reserve stronger models for low-confidence OCR or complex extraction.

#### Team design

Two small pods, each 2–4 engineers:

**Extraction Platform** — Owns the core engine, shared utilities, remote config system, telemetry pipeline, eval harness, and cost controls. Runs a "coverage oncall" rotation: triage telemetry, ship config hotfixes, maintain SLOs.

**Integrations** — Owns domain onboarding, site-specific adapters, and partner API integrations (e.g., Google Docs). Follows a lightweight runbook: reproduce → classify tier → add/adjust rules → add golden-page test → roll out behind flag → monitor.

#### Target SLOs

| Metric | DOM (Tier 0–2) | API (Tier 3) | OCR (Tier 4) |
|--------|-----------------|--------------|---------------|
| Extraction success rate | ≥ 98% | ≥ 95% | ≥ 90% |
| Latency (p95) | < 100ms | < 500ms | < 3s |
| Cost per extraction | ~$0 | ~$0 | < $0.02 |

#### Day 1 → Day 90 roadmap

**Day 1–30: Foundation.** Ship the remote config pipeline and telemetry dashboard. Instrument the extension to log every extraction attempt. Stand up the eval harness with golden pages for the initial ~10 pilot sites.

**Day 30–60: Coverage push.** Use telemetry to identify the top 30–50 domains by usage. Classify each into a tier and write config rules or adapters. Target 90%+ success rate across these domains. Begin the weekly triage cadence.

**Day 60–90: Operational maturity.** Automate the triage-to-fix pipeline (alert on new high-failure domains, auto-generate config stubs). Expand golden-page coverage to top 100 domains. Establish SLO dashboards and cost monitoring. The team should be routinely onboarding 5–10 new domains per week via config-only changes.

#### Security & correctness

- **Minimize data off-device**: send scoped snippets, not full pages. Least-privilege extension permissions.
- **Selection correctness**: treat multi-node, multi-frame, and iframe selections as first-class. Always provide fallbacks (clipboard, OCR).
- **Retention**: auditable caching policies with configurable TTLs; no long-term storage of student content.

---

## Deep dive: Google Docs adapter

Google Docs renders text via canvas inside nested iframes, so `window.getSelection()` is often empty or incomplete. This repo handles Docs with a layered strategy:

- **Precision**: capture the user's exact selection via iframe selection APIs; fall back to programmatic clipboard copy/read (`extension/content/docs.js`).
- **Enrichment**: fetch document text via the Docs API (OAuth through `chrome.identity`) and return a *scoped* context snippet — not the whole document (`extension/background.js` → `extension/google-docs-api.js`).
- **Full document (optional)**: for debugging or backfills, request the entire document text via `chrome.runtime.sendMessage({ action: 'fetchGoogleDocFull', docId })` (defaults to truncating at 200k characters).
- **Fail-safe**: if auth is denied, doc ID is missing, or quota is exhausted, degrade to selection-only mode.

`buildScopedContext()` caps returned context to ~1200 characters of surrounding paragraphs, so downstream LLM calls stay within predictable token budgets.

---

## Cost & latency control

The dominant variable cost is LLM token usage, not DOM parsing. This repo keeps spend predictable via:

- **Context shaping**: prefer paragraph-sized snippets over full-page payloads.
- **Caching**: `backend/cache.py` deduplicates OCR and translation calls (Redis or in-memory).
- **Cheap model default**: translation uses Haiku by default (`backend/translate.py`); model choice is configurable via environment variable.
- **Least-privilege payloads**: the extension sends the minimum text needed for each operation, not raw page content.
