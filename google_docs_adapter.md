# Google Docs Adapter (Clipboard + API)

## Purpose
Provide reliable word + scoped context extraction for Google Docs, where modern canvas-based rendering blocks DOM text access. The adapter keeps the current clipboard capture (what the user selected) and can optionally enrich context with the Google Docs API.

## Current Behavior (Works Today)
- **Selection capture**: Google Docs DOM text is not accessible, so `window.getSelection()` is usually empty.
- **Clipboard fallback** (current production path):
  1. User selects text.
  2. Selection handler triggers clipboard copy.
  3. Clipboard text is read and cached in `bubble.dataset` / `lastSelection`.
  4. The "Dig deeper" action sends cached text to backend.
- **Result today**: `word === context === selected text`.

## Why DOM Extraction Fails
- Modern Google Docs renders text to canvas.
- Previously used selectors (`.kix-paragraphrenderer`, `.kix-lineview`) are deprecated.
- `document.elementsFromPoint()` only returns canvas containers.

## Adapter Strategy
### Baseline (Clipboard-Only)
- **Pros**: Reliable, simple, no OAuth, no dependency on Google Docs internals.
- **Cons**: Context limited to the selected text only.

### Hybrid (Clipboard + Docs API)
- **Goal**: Preserve clipboard precision for `word`, use Docs API to provide scoped context around the selected word/phrase.
- **Behavior match**: On DOM-based sites, context is usually a local slice; the API path should mirror that while keeping tokens small.

## Data Flow (Hybrid)
1. **Clipboard** captures the selected word.
2. **Document ID** extracted from URL.
3. **OAuth token** fetched via `chrome.identity`.
4. **Docs API** pulls document body content.
5. **Scoped snippets** are extracted around the selected word/phrase.
6. **Fallback** to clipboard-only on any failure.

## Implementation Plan
### Phase 1: OAuth + URL Parsing
- `extension/manifest.json`
  - Add OAuth client ID and `https://www.googleapis.com/auth/documents.readonly`.
  - Add `identity` permission.
- `extension/auth.js`
  - `getAuthToken()` using `chrome.identity.getAuthToken()`.
  - Handle refresh and token caching.
- `extension/content.js`
  - `getDocumentId()` parses `https://docs.google.com/document/d/{id}/edit`.

### Phase 2: Docs API Client
- `extension/google-docs-api.js`
  - `fetchDocumentContent(documentId, authToken)`.
  - `extractDocumentParagraphs(documentContent)` walks the body structure to build paragraphs.
  - `buildScopedContext(paragraphs, selectedWord)` builds bounded context snippets.
- `extension/content.js`
  - Enhance `tryClipboardExtraction()` to:
    - Capture `selectedWord` via clipboard.
    - Fetch scoped context via API when possible.
    - Return `{ word: selectedWord, context: scopedContext }`.

### Phase 3: Integration + Fallbacks
- `extension/background.js`
  - Proxy API calls if needed due to CSP/CORS.
- **Graceful degradation**
  - OAuth denied → clipboard-only.
  - API failure → clipboard-only.
  - Invalid doc ID → clipboard-only.

## Pseudocode (Content Script)
```javascript
async function tryClipboardExtraction() {
  document.execCommand('copy');
  await delay(100);
  const selectedWord = (await navigator.clipboard.readText())?.trim();
  if (!selectedWord) return null;

  const docId = getDocumentId();
  if (!docId) return { word: selectedWord, context: selectedWord };

  const token = await getAuthToken();
  if (!token) return { word: selectedWord, context: selectedWord };

  const doc = await fetchDocumentContent(docId, token);
  const scoped = doc ? buildScopedContext(extractDocumentParagraphs(doc), selectedWord) : null;

  return { word: selectedWord, context: scoped?.context || selectedWord };
}
```

## Testing Checklist
- **Clipboard only**: Select text, verify `word === context`.
- **Hybrid happy path**: OAuth granted, API returns content, verify `context` is scoped snippets.
- **Auth failure**: Permission denied → clipboard-only.
- **API failure**: Network or quota issues → clipboard-only.
- **Non-Docs URL**: Clipboard-only.

## Trade-offs
**Pros**
- Scoped context (keeps token usage small).
- High precision on selected word.
- Robust fallback behavior.

**Cons**
- Requires OAuth consent and Google Cloud project.
- API latency and quota limits.
- Very large documents can still produce multiple snippets (bounded by caps).

## Alternative (Option 3: Selection Expansion)
A lightweight attempt to expand selection to paragraph boundaries and copy the paragraph. This is likely unreliable due to canvas rendering but may be worth a quick experiment.

```javascript
const sel = window.getSelection();
sel.modify('move', 'backward', 'paragraphboundary');
sel.modify('extend', 'forward', 'paragraphboundary');
document.execCommand('copy');
const paragraph = await navigator.clipboard.readText();
```

## Open Questions
- Do we want **paragraph snippets** or **fixed window snippets** for scoped context?
- What should the **context size cap** be for very large documents?
- Do we need a background proxy for API calls due to CSP in the content script?
