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
  "docs.google.com": { "method": "google-docs-api" },
  "snorkl.app": { "method": "screenshot" },
  "boomlearning.com": { "method": "screenshot" },
  "*": { "method": "dom" }
}
```

Update config server-side. No extension reinstall needed.

## Analytics

Every extraction logs:
- Domain
- Method used (dom/screenshot/google-docs-api)
- Success/failure
- Latency (ms)
- Cache hit/miss
- Unknown domain flag (for sites needing review)
