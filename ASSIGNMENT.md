# Workshop Venture Partners – Head of Engineering Working Session

This file explicitly answers the two prompts in the take-home. The implementation backing these ideas lives in:
- Extension: `extension/content/shared.js`, `extension/content/dom.js`, `extension/content/docs.js`, `extension/background.js`
- Backend: `backend/main.py`, `backend/config.py`, `backend/cache.py`, `backend/extractors/vision.py`, `backend/translate.py`
- Regression start point: `tests/test_extraction.py`

---

## 1) Methods for each sample site (full text + selection + surrounding sentence/paragraph)

### BLUF (executive summary)
- Default to **DOM extraction** whenever the site exposes real text nodes (lowest latency/cost, best controllability).
- Escalate to **site adapters** when the UX is SPA/iframe-heavy (still DOM-first, but tuned selectors + heuristics).
- Use **API adapters** for doc platforms (Google Docs) where the “real” text isn’t in the DOM.
- Use **screenshot/OCR** for canvas/interactive experiences where there is no accessible DOM text (highest cost; cache + minimize calls).
- Target a consistent contract: `{ selectionText, sentence, paragraph, fullText? }`, where `sentence/paragraph` are *bounded* snippets to keep LLM token costs predictable. In this demo, the wire format is `word` + `context` and `context` is generally “paragraph-sized” (or a scoped snippet for Docs).

### Shared mechanics (used across sites)
- **Selection**: `window.getSelection()` → normalized string (`extension/content/dom.js`, `extension/content/docs.js`).
- **Paragraph**: choose the nearest “block-like” container and use its text as paragraph context (`MDLY.findParentBlock` in `extension/content/shared.js`).
- **Sentence**: split paragraph text into sentences and select the one containing the selection (cheap to run client-side; optionally server-side for consistency). This is a straightforward next refinement on top of the existing “block context” extraction.
- **Full/main text**: use Readability/article heuristics (see the extraction pattern in `tests/test_extraction.py`) and cap length; only send full-text when needed.

### Time for Kids (example: timeforkids.com)
- **Method**: Tier 0 DOM (article-style pages).
- **Full/main text**: Readability or `article`/main-content selectors; strip nav/related content; normalize whitespace.
- **Selection + sentence/paragraph**: selection via Range; paragraph via nearest block; sentence via sentence-splitting inside that paragraph.
- **Quality / latency / cost**: high quality, low latency, essentially free (no paid extraction API).
- **Code mapping**: generic DOM selection + block context in `extension/content/dom.js`; “main text” style extraction approach shown in `tests/test_extraction.py`.

### KidsHealth (kidshealth.org)
- **Method**: Tier 0 DOM, with Tier 1 hardening for sidebars/related modules.
- **Full/main text**: prefer the article container (often stable on publisher sites); fallback to Readability.
- **Selection + sentence/paragraph**: same as above; ensure we ignore hidden/duplicated content (e.g., “print” versions).
- **Quality / latency / cost**: high quality, low latency, free.
- **Code mapping**: DOM selection plumbing in `extension/content/dom.js` + shared normalization utilities in `extension/content/shared.js`.

### Wayground / Quizizz (wayground.com)
- **Method**: Tier 4 screenshot/OCR (Wayground’s UI frequently behaves like a canvas/app shell where selection text isn’t reliably available).
- **Full/main text**: define “main text” as what’s visible in the viewport (question + choices currently on screen).
- **Selection + sentence/paragraph**: rely on the OCR output; allow “tap a word” in the OCR context panel to drive the translate flow.
- **Quality / latency / cost**: variable quality; higher latency/cost than DOM; mitigate with caching and minimizing OCR calls.
- **Code mapping**: domain routing defaults include Wayground → screenshot (`backend/config.py`, `extension/background.js`) → vision extraction (`backend/extractors/vision.py`) → OCR context panel (`extension/content/dom.js`).

### Boom Cards (wow.boomlearning.com)
- **Method**: Tier 4 screenshot/OCR (interactive/canvas-heavy experiences are common).
- **Full/main text**: define “main text” as what’s visible in the viewport (multi-scroll capture is possible but usually too slow/expensive).
- **Selection + sentence/paragraph**: if the platform doesn’t expose selection, support “tap a word” via OCR text output (or rely on visible highlight if present).
- **Quality / latency / cost**: variable quality; highest latency/cost; must cache aggressively and minimize OCR calls.
- **Code mapping**: screenshot capture + backend routing in `extension/background.js` → vision extraction in `backend/extractors/vision.py` → caching in `backend/cache.py`.

### Snorkl (snorkl.app)
- **Method**: Tier 4 screenshot/OCR (many sample activities are canvas/interactive).
- **Full/main text**: same “visible viewport” definition; optionally extract the prompt panel via DOM if available.
- **Selection + sentence/paragraph**: often no real text selection; OCR gives a reasonable “paragraph-sized” snippet for context.
- **Quality / latency / cost**: similar to Boom Cards; mitigate with cropping/downscaling + caching.
- **Code mapping**: domain routing defaults include Snorkl → screenshot (`backend/config.py`, `extension/background.js`).

### Google Docs (docs.google.com)
- **Method**: Tier 3 API adapter + clipboard fallback (Docs doesn’t reliably expose text in the DOM).
- **Full/main text**: Docs API is the reliable source of truth; cap/truncate aggressively before any downstream LLM use (server-side full-text extraction exists in `backend/extractors/google_docs.py`, but is not the default client path in this demo).
- **Selection + sentence/paragraph**:
  - get selection text via selection APIs when possible, else clipboard (`extension/content/docs.js`);
  - fetch doc text via Docs API and return *scoped* paragraph snippets around the selection (`extension/background.js`, `extension/google-docs-api.js`).
- **Quality / latency / cost**: highest quality for full text; medium latency; quota-bound; requires OAuth.
- **Code mapping**: end-to-end flow in `extension/content/docs.js` ↔ `extension/background.js` (`fetchGoogleDoc`) ↔ `extension/google-docs-api.js`.

---

## 2) Designing for hundreds of sites (approach + team)

### BLUF (executive summary)
- Treat “site coverage” as a **product surface with an operating system**: coverage ladder + remote-configured rules + evals + telemetry.
- Keep expensive paths (OCR + large-model calls) behind hard caps, caching, and progressive rollout.
- Staff two small pods: **Extraction Platform** (core engine, evals, telemetry, cost) and **Integrations** (site rules/adapters, partner APIs).

### Technical approach

**Coverage ladder + “rules as data”**
- Ship a stable adapter runtime in the extension (generic DOM engine, docs adapter, OCR path).
- Represent most site differences as declarative config (domain → method + selectors/flags) so fixes don’t require a new extension build.
- Reserve “code adapters” for the small set of sites that cannot be expressed declaratively; gate them with remotely-controlled flags.

**Remote config without extension re-download**
- Current demo: `extension/background.js` fetches `GET /config` from the backend every ~5 minutes and caches it in `chrome.storage.local`.
- Production shape: signed config payload + ETag/TTL, staged rollouts, per-domain kill-switch, and “no remote code” (store-policy safe). This lets the team patch coverage within minutes, not weeks.

**Telemetry as the driver**
- Log per-domain extraction method, success/failure, latency, cache hit/miss, and “unknown domain” signals (demo path: `backend/main.py` → `POST /analytics`).
- Use telemetry to auto-rank the next domains to fix (high usage × high failure × low effort wins first).

**Eval framework as the safety net**
- Maintain “golden pages” for top domains and run extraction in CI with Playwright (starting point: `tests/test_extraction.py`).
- Score outputs with a lightweight rubric: main-text completeness, noise, selection accuracy, sentence/paragraph correctness, and latency budgets.
- Use evals to safely swap providers (OCR model, LLM model) without silent regressions.

**Cost model + cheap LLM tiering**
- Default to free DOM parsing; treat OCR and large-context LLM calls as exceptions.
- Cache aggressively (`backend/cache.py`) and always bound context (paragraph/sentence windows, not full docs/pages).
- Use a smaller/cheaper model for “everyday” tasks (e.g., translation in `backend/translate.py`) and reserve stronger models for hard OCR or low-confidence cases; optionally replace the cheap tier with a local/open-source model when infrastructure allows.

### Team design (who builds and maintains it)

**Extraction Platform (2–4 engineers)**
- Owns core extraction engine, shared utilities, remote config system, telemetry, eval harness, and cost controls.
- Runs the “coverage oncall” rotation: triage failures, ship config hotfixes, and maintain SLOs (success rate, p95 latency, $/extraction).

**Integrations (2–4 engineers)**
- Owns domain onboarding, site adapters, and partner/API integrations (e.g., Docs).
- Maintains a lightweight runbook: reproduce → classify tier → add/adjust rules → add golden → rollout behind flag → monitor.

Security: minimize data sent off-device; redact/clip aggressively and keep auditable retention/caching policies.  
Selection correctness: treat multi-node + iframe selections as first-class; always provide fallbacks (clipboard/OCR) and a bounded context contract.
