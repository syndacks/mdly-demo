# Medley Content Extraction (Demo)

Chrome extension + local FastAPI backend for extracting (1) the main text of a page/document and (2) a user’s selection plus surrounding context. This repo is intentionally small, but structured like a system that can scale to hundreds of domains via a coverage ladder + remote-configured site rules.

## Quick start

### Backend (FastAPI)
```bash
cd backend
pip install -r requirements.txt
cp .env.example .env  # Add API keys (backend reads both `backend/.env` and repo-root `.env`)
uvicorn main:app --reload
```

### Extension (Chrome MV3)
1. Open `chrome://extensions`
2. Enable Developer Mode
3. Load unpacked → select `extension/`

## Architecture (where to look)

**Extension**
- `extension/content/shared.js`: shared helpers, UI bubble, and messaging utilities.
- `extension/content/dom.js`: generic DOM selection → block-level context (default for most sites).
- `extension/content/docs.js`: Google Docs adapter (iframe-aware) with clipboard fallback + optional Docs API context.
- `extension/background.js`: service worker; fetches site config, captures screenshots, fetches Google Docs context, calls backend.

**Backend**
- `backend/main.py`: API routes (`/config`, `/extract`, `/translate`, `/analytics`).
- `backend/config.py`: per-domain site rules (method routing).
- `backend/extractors/vision.py`: screenshot/OCR path (vision LLM).
- `backend/extractors/google_docs.py`: (optional) server-side Docs API path.
- `backend/cache.py`: caches to control cost/latency (Redis optional; in-memory fallback).
- `backend/translate.py`: “cheap LLM by default” translation (model configurable via env).

## Coverage ladder (how we scale)

| Tier | Technique | Typical use | Quality | Cost / latency |
|---|---|---|---|---|
| 0 | Generic DOM extraction | Articles / text-heavy LMS pages | High | Lowest |
| 1 | DOM hardening | SPAs, iframes, weird markup | High | Low |
| 2 | Site adapter | Complex layouts (e.g., quiz UIs) | High | Low–Med |
| 3 | Partner/API adapter | Google Docs, other doc platforms | Highest | Med (quota-bound) |
| 4 | Screenshot → OCR | Canvas/interactive content | Variable | Highest |
| 5 | LLM post-processing | Cleanup / fallback summarization | Variable | Variable |

## Site config (update coverage without re-installing)

The extension periodically fetches site rules and merges them with built-in defaults. In this demo:
- Rules live in `backend/config.py` and are served via `GET /config` (`backend/main.py`).
- The extension refreshes every ~5 minutes and caches the latest config in `chrome.storage.local` (`extension/background.js`).

Production shape (same idea, more guardrails): signed/verified JSON config, ETags, per-domain kill-switches, and “data-only” rules (no remote code) so most fixes ship without asking users to reload or re-download the extension.

## Deep dive: Google Docs adapter (why it’s special)

Google Docs is not a normal DOM-text page: modern docs render text via canvas and nested iframes, so `window.getSelection()` is often empty or incomplete.

This repo handles Docs with a “precision + enrichment” strategy:
- **Precision**: keep the user’s exact selection via selection APIs when available, otherwise clipboard copy/read (`extension/content/docs.js`).
- **Enrichment**: optionally fetch document text via the Docs API (OAuth via `chrome.identity`) and return a *scoped* context snippet rather than the whole document (`extension/background.js`, `extension/auth.js`, `extension/google-docs-api.js`).
- **Fail safe**: if anything fails (no doc ID, auth denied, quota errors), degrade to selection-only.

Cost control for Docs: `buildScopedContext(...)` intentionally returns a bounded number of paragraph-sized snippets around the selection, so downstream LLM calls don’t accidentally inherit the full-document token cost.

## Cost / latency control (what matters most)

The dominant variable cost is downstream LLM usage (tokens), not DOM parsing. This repo keeps spend predictable via:
- **Context shaping**: prefer paragraph/sentence-sized context over full-page/full-doc payloads.
- **Caching**: `backend/cache.py` caches results to avoid repeated paid OCR/LLM calls.
- **Cheap model default**: translation uses a smaller/cheaper model by default (`backend/translate.py`), with model choice configurable via env.

Security: least-privilege extension permissions and “minimum necessary text” payloads (avoid sending raw pages when a scoped snippet is enough).  
Selection correctness: handles multi-frame Docs selection + clipboard/OCR fallbacks; degrades gracefully when selection APIs fail.
