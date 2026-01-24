# Google Docs Text Extraction Approach

## Problem
Traditional DOM-based text extraction doesn't work in modern Google Docs due to canvas-based rendering. The document content is not accessible via standard DOM traversal.

## Failed Approaches

### 1. DOM Traversal with `.kix-paragraphrenderer` and `.kix-lineview`
- **Why it failed**: These CSS classes existed in older Google Docs but are deprecated in the canvas-based rendering system
- **What we tried**:
  - `window.getSelection()` returns only whitespace
  - `document.elementsFromPoint()` finds only canvas containers (`.kix-appview-editor`, `.kix-page-paginated`)
  - No accessible text nodes in the DOM at selection points

### 2. Google Docs API for Full Context
- **Status**: Not yet implemented (Option 1 from original plan)
- **Would provide**: Full paragraph context via API call
- **Current workaround**: Using clipboard content as both word and context

## Working Solution: Clipboard-Based Extraction

### How It Works
1. **User selects text** in Google Docs
2. **Selection event fires** → standard `window.getSelection()` usually returns empty/whitespace
3. **Clipboard fallback** triggers immediately:
   - `document.execCommand('copy')` copies the selected text
   - `navigator.clipboard.readText()` reads the clipboard content
   - Result cached in `bubble.dataset` and `lastSelection`
4. **"Dig deeper" button appears** with cached data
5. **User clicks button** → sends cached text to backend

### Key Code Flow
```javascript
// On selection (handleSelectionAfterEvent)
if (!shown && allowFallback) {
  if (domain === 'docs.google.com') {
    const clipResult = await tryClipboardExtraction();
    // Cache result in bubble.dataset and lastSelection
  }
}

// On button click (extractFromDOM)
const word = bubble.dataset.selectedWord || lastSelection.word;
sendToBackend(word, context);
```

### Advantages
- Works reliably in modern Google Docs canvas mode
- Captures exactly what the user selected
- No dependency on Google Docs internal class names or DOM structure

### Limitations
- Uses deprecated `document.execCommand('copy')` (still widely supported)
- Context is limited to selected text (not full paragraph)
- Requires clipboard permissions in manifest

## Future Enhancement: Google Docs API Integration
- Use clipboard for selected word (Option 3)
- Use Google Docs API to fetch full paragraph context (Option 1)
- Hybrid approach provides both precision and broader context
