# Option 1: Google Docs API Integration for Context Extraction

## Goal
Enhance the current clipboard-based approach to capture the full surrounding paragraph context using the Google Docs API, while keeping the clipboard method for the selected word.

## Current State
- Clipboard extraction works: captures exactly what user selects (e.g., "millions")
- Limitation: `word` = `context` = selected text only
- No surrounding paragraph context

## Proposed Solution: Hybrid Approach
1. **Use clipboard** for the selected word (already working)
2. **Use Google Docs API** to fetch the **entire document content** as context

This matches the behavior on other sites (e.g., timeforkids.com) where DOM extraction provides:
- `word`: The selected text
- `context`: The entire article/page content (not just the paragraph)

## Implementation Plan

### Phase 1: Infrastructure Setup

#### 1.1 Add Google OAuth Configuration
**File**: `extension/manifest.json`
- Add OAuth2 client ID and scopes
- Add `https://www.googleapis.com/auth/documents.readonly` scope
- Add identity permission for OAuth flow

**File**: New `extension/auth.js`
- Implement OAuth flow using `chrome.identity.getAuthToken()`
- Store token securely
- Handle token refresh
- Export `getAuthToken()` function

#### 1.2 Extract Document ID from URL
**File**: `extension/content.js`
- Add function `getDocumentId()` to parse document ID from Google Docs URL
- Format: `https://docs.google.com/document/d/{documentId}/edit`
- Return null if not a valid Google Docs URL

### Phase 2: Google Docs API Integration

#### 2.1 Create API Client
**File**: New `extension/google-docs-api.js`
- Function `fetchDocumentContent(documentId, authToken)`
  - Makes API call to `https://docs.googleapis.com/v1/documents/{documentId}`
  - Returns full document structure
- Function `extractAllDocumentText(documentContent)`
  - Extracts all text from the entire document (not just one paragraph)
  - Walks through document body structure to collect all text content
  - Returns concatenated plain text of the entire document
  - This matches the DOM extraction behavior on other sites where context = full page content

#### 2.2 Update Content Script
**File**: `extension/content.js`

Modify `tryClipboardExtraction()`:
```javascript
async function tryClipboardExtraction() {
  debugLog('[EXTRACT] Trying clipboard extraction');

  try {
    // 1. Get selected word via clipboard (existing code)
    document.execCommand('copy');
    await new Promise(resolve => setTimeout(resolve, 100));
    const clipboardText = await navigator.clipboard.readText();
    const selectedWord = clipboardText?.trim();

    if (!selectedWord) return null;

    // 2. Get document ID
    const docId = getDocumentId();
    if (!docId) {
      // Not a Google Doc or can't parse ID
      return { word: selectedWord, context: selectedWord };
    }

    // 3. Get auth token
    const authToken = await getAuthToken();
    if (!authToken) {
      debugLog('[EXTRACT] No auth token, using selected text as context');
      return { word: selectedWord, context: selectedWord };
    }

    // 4. Fetch document via API
    const docContent = await fetchDocumentContent(docId, authToken);
    if (!docContent) {
      debugLog('[EXTRACT] Failed to fetch doc content, using selected text as context');
      return { word: selectedWord, context: selectedWord };
    }

    // 5. Extract ALL text from document (entire doc content)
    const fullDocumentText = extractAllDocumentText(docContent);
    const context = fullDocumentText || selectedWord;

    debugLog('[EXTRACT] ✓ Got full document as context from API:', {
      word: selectedWord.substring(0, 50),
      contextLength: context.length,
      contextPreview: context.substring(0, 100)
    });

    return { word: selectedWord, context };

  } catch (err) {
    debugLog('[EXTRACT] ❌ API extraction failed:', err);
    // Fallback to clipboard-only
    return clipboardText ? { word: clipboardText.trim(), context: clipboardText.trim() } : null;
  }
}
```

Add helper function:
```javascript
function getDocumentId() {
  // Extract from URL like: https://docs.google.com/document/d/1ABC.../edit
  const match = window.location.href.match(/\/document\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : null;
}
```

#### 2.3 Update Background Script
**File**: `extension/background.js`
- Add message handler for API requests (if needed for CORS)
- May need to proxy API calls through background script due to CSP

### Phase 3: Error Handling & Fallbacks

#### 3.1 Graceful Degradation
- If OAuth fails → fallback to clipboard-only (current behavior)
- If API call fails → fallback to clipboard-only
- If paragraph not found → use selected text as context
- Never block or show errors to user - silently degrade

#### 3.2 User Permissions
- First-time OAuth flow will show Google permission prompt
- User must grant `documents.readonly` permission
- Store token for future use

### Phase 4: Testing & Verification

#### 4.1 Test Cases
1. **Happy path**: Select word → clipboard captures word → API fetches paragraph
2. **Auth failure**: User denies permission → fallback to clipboard-only
3. **API failure**: Network error → fallback to clipboard-only
4. **Text not found**: Selected text not in API response → use selected text as context
5. **Non-Google Docs**: Extension still works on other sites with clipboard-only

#### 4.2 Manual Testing
1. Enable debug mode: `localStorage.setItem('mdlyDebug', '1')`
2. Open Google Docs document
3. Grant OAuth permissions when prompted
4. Select a word (e.g., "millions")
5. Verify logs show:
   - Clipboard captured: "millions"
   - Document ID extracted
   - Auth token obtained
   - API call successful
   - Full document text extracted
6. Verify backend receives:
   - `word`: "millions"
   - `context`: **entire Google Doc content** (matches DOM extraction behavior on other sites)

#### 4.3 Compare with DOM Extraction Behavior
Test on timeforkids.com (or other DOM-based site):
1. Select a word → verify `context` = full article text
2. Test same flow on Google Docs → verify `context` = full document text
3. Both should provide equivalent context scope

## Files to Create
- `extension/auth.js` - OAuth flow
- `extension/google-docs-api.js` - API client

## Files to Modify
- `extension/manifest.json` - Add OAuth config and permissions
- `extension/content.js` - Enhance `tryClipboardExtraction()`
- `extension/background.js` - Add API proxy (if needed)

## Dependencies
- Google Cloud Project with Docs API enabled
- OAuth 2.0 Client ID configured for Chrome extension
- `chrome.identity` API for authentication

## Trade-offs
**Pros**:
- **Entire document context** (matches DOM extraction behavior on other sites)
- Much better context for AI processing (full doc vs. just selected word)
- Clean separation: clipboard for precision, API for context
- Graceful fallback to current behavior if API fails

**Cons**:
- Requires OAuth permission (one-time user action)
- Additional API latency (~200-500ms)
- Requires Google Cloud project setup
- API quota limits (10,000 requests/day free tier)
- Large documents may result in very long context strings (but this matches DOM extraction behavior)

## Alternative: Programmatic Selection Expansion (Option 3)
If API integration is too complex, we could try:
```javascript
// After clipboard capture
const sel = window.getSelection();
sel.modify('move', 'backward', 'paragraphboundary');
sel.modify('extend', 'forward', 'paragraphboundary');
document.execCommand('copy');
const paragraph = await navigator.clipboard.readText();
```

This is hacky and may not work in Google Docs canvas mode, but worth trying as a lightweight alternative.
