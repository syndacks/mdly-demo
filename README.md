# Medley Content Extraction System

Chrome extension + Python backend for extracting words and context from educational websites to power ELL scaffolded instruction.

## What it does

Student selects a word → Extension extracts word + surrounding context → Backend returns context to Medley for LLM-powered explanation.

## Three extraction methods

| Method | Sites | How it works |
|--------|-------|--------------|
| DOM | Default (Time for Kids, KidsHealth, Quizizz, etc.) | `window.getSelection()` + walk to parent block |
| Screenshot/OCR | Image-based (Boom Cards, Snorkl) | `chrome.tabs.captureVisibleTab()` → Vision model |
| Google Docs API | docs.google.com | `chrome.identity.getAuthToken()` → Docs API |

## Components

```
medley-extraction/
├── extension/           # Chrome extension
│   ├── manifest.json
│   ├── background.js    # Service worker, handles API calls
│   ├── content.js       # Injected into pages, handles extraction
│   └── popup.html/js    # User clicks to trigger extraction
├── backend/             # Python API
│   ├── main.py          # FastAPI app
│   ├── extractors/
│   │   ├── vision.py    # Screenshot OCR
│   │   └── google_docs.py
│   ├── config.py        # Site rules
│   ├── cache.py         # word+URL cache
│   └── analytics.py     # Logging
└── tests/
    └── sites/           # Per-site extraction tests
```

## Quick start

### Backend
```bash
cd backend
pip install -r requirements.txt
cp .env.example .env  # Add API keys
uvicorn main:app --reload
```

### Extension
1. Go to `chrome://extensions`
2. Enable Developer Mode
3. Load unpacked → select `extension/` folder

## Config

Site rules fetched from backend on extension startup:

```json
{
  "snorkl.app": { "method": "screenshot" },
  "student.snorkl.app": { "method": "screenshot" },
  "boomlearning.com": { "method": "screenshot" },
  "wow.boomlearning.com": { "method": "screenshot" },
  "*": { "method": "dom" }
}
```

Update config server-side. No extension reinstall needed.
Google Docs is handled separately (canvas rendering breaks DOM extraction); see cost notes below.

## Analytics

Every extraction logs:
- Domain
- Method used (dom/screenshot; backend also supports google-docs-api)
- Success/failure
- Latency (ms)
- Cache hit/miss
- Unknown domain flag (for sites needing review)

## Cost / latency tradeoffs (DOM vs Screenshot/OCR vs Google Docs)

Dominant cost driver is *how much context we later send to the LLM* (tokens scale ~linearly with context length). Prefer "sentence/paragraph around selection" over "full page/doc", and hard-cap context size.

| Domain(s) | Method used | What we return today | Full-text option | Sentence/paragraph option | Quality / cost / latency notes |
|---|---|---|---|---|---|
| `*` (Time for Kids, KidsHealth, Quizizz, etc.) | DOM | `window.getSelection()` + walk up to a parent block (`P`/`DIV`/`ARTICLE`/etc.) → `context = block.innerText` | Extract article/body text (high token cost; may exceed LLM context window on long pages) | Prefer nearest `<p>/<li>` and/or a small window around the selected word (low token cost) | Lowest latency and no paid extraction API; main risk is over-capturing (big `DIV`) or DOM-unfriendly pages. |
| `snorkl.app`, `student.snorkl.app`, `boomlearning.com`, `wow.boomlearning.com` | Screenshot/OCR (Vision model) | `chrome.tabs.captureVisibleTab()` → backend Claude Vision (`claude-sonnet-4-20250514`) returns `{word, context}` | Only the visible viewport unless we implement multi-scroll capture (very high latency/cost) | Already what the prompt asks for; can improve by cropping/downscaling before sending | Highest latency and cost (image + LLM), subject to Anthropic rate limits; best for canvas/image-heavy UIs where DOM is inaccessible; accuracy depends on highlight visibility and screenshot quality. |
| `docs.google.com` (special-case) | Clipboard + optional Docs API | Clipboard copy/read → `word = selected text`; when OAuth succeeds, `context = full doc text` from Docs API | Docs API can return full document reliably (but token cost can be huge if forwarded to LLM) | Prefer: Docs API text + extract a bounded window around the first matching occurrence of the selected text (fallback to selection-only) | Medium latency (OAuth + 1 API call) and subject to Google API quotas; best quality for "full text", but needs truncation/windowing to control LLM token costs. |

Caching note: backend caches DOM results by `word:url` and screenshot results by `url`, which helps control paid API usage on repeat lookups.
