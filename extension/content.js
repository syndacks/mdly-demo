// Google Docs bubble + copy-capture extraction
const frameInfo = window === window.top ? 'TOP FRAME' : `IFRAME (${window.frameElement?.className || 'unknown'})`;
console.log(`[MDLY] Content script loaded in ${frameInfo}. Hostname:`, location.hostname);

// Check if we're in Google Docs (top frame or editor iframe)
const frameEl = window.frameElement;
const isDocsTextFrame = !!frameEl && (
  frameEl.classList?.contains('docs-texteventtarget-iframe') ||
  String(frameEl.className || '').includes('docs-texteventtarget-iframe')
);
const isGoogleDocs = location.hostname === 'docs.google.com' ||
                     location.hostname.endsWith('.docs.google.com') ||
                     isDocsTextFrame;

const isTopFrame = window === window.top;
let showOcrContextPanel = null;
let hideOcrContextPanel = null;
const bubble = isTopFrame ? document.createElement('button') : null;
if (bubble) {
  bubble.id = 'mdly-dig-deeper';
  bubble.type = 'button';
  bubble.textContent = 'Translate';
  bubble.style.cssText = [
    'position: fixed !important',
    'z-index: 2147483647 !important',
    'display: none !important',
    'padding: 8px 14px !important',
    'border-radius: 999px !important',
    'border: none !important',
    'background: #2563eb !important',
    'color: #ffffff !important',
    'font: 600 13px/1.2 Arial, sans-serif !important',
    'box-shadow: 0 4px 12px rgba(37, 99, 235, 0.4) !important',
    'cursor: pointer !important',
    'user-select: none !important',
    'pointer-events: auto !important'
  ].join(';');
  // Append to body instead of documentElement for better positioning in iframes
  (document.body || document.documentElement).appendChild(bubble);
  console.log('[MDLY] Bubble created and attached to:', document.body ? 'body' : 'documentElement');
}

// Listen for extraction requests from popup/background
chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request.action === 'extract') {
    const result = extractSelection();
    sendResponse(result);
  }
  if (request.action === 'showOcrContext') {
    const { context } = request || {};
    if (!isGoogleDocs && isTopFrame && context && typeof showOcrContextPanel === 'function') {
      showOcrContextPanel(context);
    }
    sendResponse({ success: true });
  }
  if (request.action === 'clearOcrContext') {
    if (!isGoogleDocs && isTopFrame && typeof hideOcrContextPanel === 'function') {
      hideOcrContextPanel();
    }
    sendResponse({ success: true });
  }
  return true; // Keep channel open for async
});

let dictionaryCard = null;
let dictionaryCardParts = null;

function ensureDictionaryCard() {
  if (!isTopFrame) return null;

  if (!document.getElementById('mdly-dictionary-style')) {
    const style = document.createElement('style');
    style.id = 'mdly-dictionary-style';
    style.textContent = `
#mdly-dictionary-card {
  --mdly-card-bg: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
  --mdly-card-border: #e5e7eb;
  --mdly-card-text: #0f172a;
  --mdly-card-muted: #475569;
  --mdly-card-accent: #0f766e;
  --mdly-card-shadow: 0 18px 40px rgba(15, 23, 42, 0.18);
  position: fixed;
  right: 24px;
  top: 80px;
  width: 280px;
  border-radius: 14px;
  border: 1px solid var(--mdly-card-border);
  background: var(--mdly-card-bg);
  box-shadow: var(--mdly-card-shadow);
  color: var(--mdly-card-text);
  font-family: "Avenir Next", "Gill Sans", "Trebuchet MS", sans-serif;
  z-index: 2147483647;
  opacity: 0;
  transform: translateY(8px);
  transition: opacity 160ms ease, transform 180ms ease;
  display: none;
  pointer-events: none;
}
#mdly-dictionary-card.mdly-dict-visible {
  opacity: 1;
  transform: translateY(0);
  pointer-events: auto;
}
#mdly-dictionary-card .mdly-dict-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  border-bottom: 1px solid #eef2f7;
}
#mdly-dictionary-card .mdly-dict-title {
  font-weight: 700;
  letter-spacing: 0.2px;
  color: var(--mdly-card-accent);
}
#mdly-dictionary-card .mdly-dict-close {
  border: none;
  background: transparent;
  color: #64748b;
  font-size: 16px;
  cursor: pointer;
  padding: 2px 6px;
  line-height: 1;
}
#mdly-dictionary-card .mdly-dict-body {
  padding: 14px;
}
#mdly-dictionary-card .mdly-dict-word {
  font-family: "Palatino", "Palatino Linotype", "Book Antiqua", serif;
  font-size: 20px;
  font-weight: 600;
  margin-bottom: 6px;
  word-break: break-word;
}
#mdly-dictionary-card .mdly-dict-translation {
  font-size: 15px;
  color: var(--mdly-card-text);
}
#mdly-dictionary-card .mdly-dict-context {
  margin-top: 10px;
  font-size: 12px;
  color: var(--mdly-card-muted);
}
#mdly-dictionary-card .mdly-dict-context summary {
  cursor: pointer;
  font-weight: 600;
  color: var(--mdly-card-accent);
  list-style: none;
}
#mdly-dictionary-card .mdly-dict-context summary::-webkit-details-marker {
  display: none;
}
#mdly-dictionary-card .mdly-dict-context-body {
  margin-top: 6px;
  color: var(--mdly-card-muted);
  line-height: 1.4;
  max-height: 140px;
  overflow: auto;
  padding-right: 4px;
  white-space: pre-wrap;
}
#mdly-dictionary-card .mdly-dict-status {
  margin-top: 8px;
  font-size: 12px;
  color: var(--mdly-card-muted);
}
`;
    (document.head || document.documentElement).appendChild(style);
  }

  if (dictionaryCard) return dictionaryCard;

  const card = document.createElement('div');
  card.id = 'mdly-dictionary-card';
  card.innerHTML = `
    <div class="mdly-dict-header">
      <div class="mdly-dict-title">Dictionary+</div>
      <button class="mdly-dict-close" type="button" aria-label="Close">x</button>
    </div>
    <div class="mdly-dict-body">
      <div class="mdly-dict-word" data-mdly-word></div>
      <div class="mdly-dict-translation" data-mdly-translation></div>
      <details class="mdly-dict-context" data-mdly-context-details>
        <summary>Context</summary>
        <div class="mdly-dict-context-body" data-mdly-context></div>
      </details>
      <div class="mdly-dict-status" data-mdly-status></div>
    </div>
  `;
  (document.body || document.documentElement).appendChild(card);
  dictionaryCard = card;
  dictionaryCardParts = {
    word: card.querySelector('[data-mdly-word]'),
    translation: card.querySelector('[data-mdly-translation]'),
    status: card.querySelector('[data-mdly-status]'),
    context: card.querySelector('[data-mdly-context]'),
    contextDetails: card.querySelector('[data-mdly-context-details]')
  };
  const closeBtn = card.querySelector('.mdly-dict-close');
  closeBtn?.addEventListener('click', () => hideDictionaryCard());
  return card;
}

function showDictionaryCard() {
  const card = ensureDictionaryCard();
  if (!card) return;
  card.style.display = 'block';
  requestAnimationFrame(() => {
    card.classList.add('mdly-dict-visible');
  });
}

function hideDictionaryCard() {
  if (!dictionaryCard) return;
  dictionaryCard.classList.remove('mdly-dict-visible');
  setTimeout(() => {
    if (dictionaryCard) dictionaryCard.style.display = 'none';
  }, 200);
}

function setDictionaryCardState({ word, translation, status, context }) {
  const card = ensureDictionaryCard();
  if (!card || !dictionaryCardParts) return;
  dictionaryCardParts.word.textContent = word || 'No text selected';
  dictionaryCardParts.translation.textContent = translation || '';
  dictionaryCardParts.status.textContent = status || '';
  if (dictionaryCardParts.context) {
    dictionaryCardParts.context.textContent = context || 'No context available.';
  }
  if (dictionaryCardParts.contextDetails) {
    dictionaryCardParts.contextDetails.open = false;
  }
  showDictionaryCard();
}

function requestTranslation(word, context) {
  return new Promise((resolve) => {
    const payload = { action: 'translateWord', word, targetLang: 'Spanish' };
    const trimmedContext = typeof context === 'string' ? context.trim() : '';
    if (trimmedContext && trimmedContext !== word) {
      payload.context = trimmedContext.substring(0, 400);
    }
    chrome.runtime.sendMessage(
      payload,
      (response) => {
        if (chrome.runtime.lastError) {
          resolve({ success: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(response || { success: false, error: 'empty_response' });
      }
    );
  });
}

if (isGoogleDocs) {
  console.log(`[MDLY] Initializing Google Docs overlay in ${frameInfo}...`);
  const debugEnabled = (() => {
    try {
      return localStorage.getItem('mdlyDebug') === '1';
    } catch (e) {
      return false;
    }
  })();
  const debugLog = (...args) => {
    if (debugEnabled) console.log('[MDLY DEBUG]', ...args);
  };
  if (!bubble) {
    debugLog('[MDLY] Bubble not created (not top frame).');
  }

  let hideTimer = null;
  let lastMouseX = null;
  let lastMouseY = null;
  let isMouseDown = false;
  let didDrag = false;
  let dragStart = { x: 0, y: 0 };
  let lastSelection = { word: '', context: '' };
  let lastDocsSource = null;
  let selectionDebounce = null;
  let lastMouseUpAt = 0;

  // Track mouse position globally — use window + capture to beat Google Docs event handling
  window.addEventListener('mousemove', (e) => {
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
    if (isMouseDown) {
      const dx = Math.abs(e.clientX - dragStart.x);
      const dy = Math.abs(e.clientY - dragStart.y);
      if (dx + dy > 6) didDrag = true;
    }
  }, true);
  window.addEventListener('mouseup', (e) => {
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
  }, true);
  window.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    isMouseDown = true;
    didDrag = false;
    dragStart = { x: e.clientX, y: e.clientY };
  }, true);
  window.addEventListener('mouseup', () => {
    isMouseDown = false;
  }, true);

  function hideBubble() {
    if (!bubble) return;
    bubble.style.display = 'none';
    bubble.textContent = 'Translate';
  }

  function showBubbleAt(x, y) {
    if (!bubble) return;
    // Clamp to viewport bounds (fixed positioning = viewport-relative)
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    x = Math.max(8, Math.min(x, vw - 120));
    y = Math.max(8, Math.min(y, vh - 50));

    bubble.style.setProperty('left', `${x}px`, 'important');
    bubble.style.setProperty('top', `${y}px`, 'important');
    bubble.style.setProperty('display', 'block', 'important');

    debugLog('Bubble display set to:', {
      display: bubble.style.display,
      left: bubble.style.left,
      top: bubble.style.top
    });
  }

  function showFallbackAt(x, y) {
    if (isTopFrame) {
      showBubbleAt(x, y);
    } else {
      postToTop('docsShowFallback', { x, y });
    }
  }

  function getSelectionRect(sel) {
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    const rects = Array.from(range.getClientRects());
    const rect = rects.find((r) => r.width > 0 && r.height > 0) || range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;
    return rect;
  }

  function getSelectionContext(sel) {
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    const baseNode = range.commonAncestorContainer;
    const baseEl = baseNode?.nodeType === Node.ELEMENT_NODE ? baseNode : baseNode?.parentElement;
    if (!baseEl) return null;

    // Try to get broader context from parent elements
    return stripZeroWidth(baseEl.textContent || baseEl.innerText || '').trim();
  }

  function postToTop(type, payload) {
    if (isTopFrame) return;
    window.top.postMessage({ __mdly: true, type, payload }, '*');
  }

  function getPageMeta() {
    const href = isTopFrame ? window.location.href : (document.referrer || window.location.href);
    let domain = '';
    try {
      domain = new URL(href).hostname;
    } catch (e) {
      domain = window.location.hostname || '';
    }
    return { url: href, domain };
  }

  function getDocumentId() {
    const candidates = [window.location.href, document.referrer].filter(Boolean);
    for (const href of candidates) {
      const match = href.match(/\/document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9-_]+)/);
      if (match) return match[1];
    }
    return null;
  }

  function fetchGoogleDocContext(docId, selectedText) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(
        { action: 'fetchGoogleDoc', docId, selectedText },
        (response) => {
          if (chrome.runtime.lastError) {
            resolve({ success: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve(response || { success: false, error: 'empty_response' });
        }
      );
    });
  }

  // Note: DOM-based extraction no longer works in modern Google Docs (canvas rendering)
  // This function is kept for potential future use but currently returns null
  function getTextFromKixSelection() {
    debugLog('[EXTRACT] getTextFromKixSelection() - DOM extraction (deprecated for Google Docs canvas mode)');
    return null;
  }

  function computeSelectionPayload(e) {
    const sel = window.getSelection();
    debugLog('[SELECTION] computeSelectionPayload called:', {
      hasSel: !!sel,
      rangeCount: sel?.rangeCount,
      toString: sel?.toString()?.substring(0, 50),
      isCollapsed: sel?.isCollapsed
    });

    if (!sel || sel.rangeCount === 0) return null;

    let selectedText = stripZeroWidth(sel.toString().trim());
    let context;

    if (selectedText) {
      context = getSelectionContext(sel) || selectedText;
      debugLog('[SELECTION] Text extracted from selection API:', {
        word: selectedText.substring(0, 50),
        context: context?.substring(0, 100)
      });
    } else {
      // In Google Docs canvas mode, selection API often returns empty
      // We'll handle this with clipboard extraction in the fallback
      debugLog('[SELECTION] Selection API empty, will try clipboard in fallback');
      return null;
    }

    if (!selectedText) {
      debugLog('[SELECTION] No text extracted, returning null');
      return null;
    }

    lastSelection = { word: selectedText, context };
    debugLog('[SELECTION] Updated lastSelection cache:', {
      word: selectedText.substring(0, 50),
      context: context?.substring(0, 100)
    });

    // Determine bubble position
    const rect = getSelectionRect(sel);
    let x, y;

    if (rect) {
      // Selection rect looks reliable — use it
      x = rect.right + 8;
      y = rect.top < 40 ? rect.bottom + 8 : rect.top - 30;
      debugLog('[SELECTION] Using selection rect for position:', { x, y });
    } else if ((e && typeof e.clientX === 'number') || lastMouseX !== null) {
      // Fallback to mouse position (Google Docs canvas doesn't give real rects)
      x = (e && typeof e.clientX === 'number' ? e.clientX : lastMouseX) + 10;
      y = (e && typeof e.clientY === 'number' ? e.clientY : lastMouseY) - 40;
      debugLog('[SELECTION] Using mouse position for bubble:', { x, y });
    } else {
      debugLog('[SELECTION] No position available, returning null');
      return null;
    }

    if (!isTopFrame && frameEl?.getBoundingClientRect) {
      const frameRect = frameEl.getBoundingClientRect();
      x += frameRect.left;
      y += frameRect.top;
      debugLog('[SELECTION] Adjusted position for iframe:', { x, y });
    }

    const payload = {
      word: selectedText,
      context,
      x,
      y
    };
    debugLog('[SELECTION] Final payload:', {
      word: payload.word.substring(0, 50),
      context: payload.context?.substring(0, 100),
      x: payload.x,
      y: payload.y
    });

    return payload;
  }

  function handleSelectionEvent(e) {
    const payload = computeSelectionPayload(e);
    if (!payload) {
      debugLog('[CACHE] No payload from computeSelectionPayload, not caching');
      return false;
    }

    if (isTopFrame) {
      bubble.dataset.selectedWord = payload.word;
      bubble.dataset.context = payload.context;
      debugLog('[CACHE] Cached to bubble.dataset:', {
        selectedWord: bubble.dataset.selectedWord?.substring(0, 50),
        context: bubble.dataset.context?.substring(0, 100),
        bubbleDisplayBefore: bubble.style.display
      });
      showBubbleAt(payload.x, payload.y);
      debugLog('[CACHE] Bubble shown at position:', {
        x: payload.x,
        y: payload.y,
        bubbleDisplayAfter: bubble.style.display
      });
    } else {
      debugLog('[CACHE] Sending selection to top frame from iframe:', {
        word: payload.word.substring(0, 50),
        context: payload.context?.substring(0, 100)
      });
      postToTop('docsSelection', payload);
    }
    return true;
  }

  function scheduleHide() {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => hideBubble(), 4000);
  }



  async function handleSelectionAfterEvent(e, allowFallback) {
    const shown = handleSelectionEvent(e);
    if (shown && isTopFrame) {
      debugLog('[SELECTION] Selection event handled successfully, scheduling hide');
      scheduleHide();
      return;
    }

    if (!shown && allowFallback) {
      debugLog('[SELECTION] Selection event failed, trying clipboard fallback extraction');

      // For Google Docs, use clipboard extraction immediately on selection
      const { domain } = getPageMeta();
      if (domain === 'docs.google.com') {
        debugLog('[SELECTION] Google Docs detected, trying clipboard extraction');
        const clipResult = await tryClipboardExtraction();
        if (clipResult && isTopFrame && bubble) {
          lastSelection = { word: clipResult.word, context: clipResult.context };
          bubble.dataset.selectedWord = clipResult.word;
          bubble.dataset.context = clipResult.context;
          debugLog('[CACHE] Clipboard: cached to bubble.dataset and lastSelection:', {
            word: clipResult.word.substring(0, 50),
            context: clipResult.context?.substring(0, 100)
          });

          // Show bubble at mouse position
          const fx = (e && typeof e.clientX === 'number' ? e.clientX : lastMouseX) + 8;
          const fy = (e && typeof e.clientY === 'number' ? e.clientY : lastMouseY) - 30;
          if (fx != null && fy != null) {
            debugLog('[SELECTION] Showing bubble at:', { x: fx, y: fy });
            showFallbackAt(fx, fy);
            if (isTopFrame) scheduleHide();
          }
        } else {
          debugLog('[SELECTION] Clipboard extraction failed');
        }
      }
    }
  }

  document.addEventListener('mouseup', (e) => {
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
    lastMouseUpAt = Date.now();
    // Small delay to let selectionchange fire first so the selection is established
    setTimeout(() => {
      handleSelectionAfterEvent(e, didDrag);
    }, 10);
  }, true);

  function scheduleSelectionHandle(e, allowFallback) {
    if (isMouseDown) return;
    if (Date.now() - lastMouseUpAt < 120) return;
    if (selectionDebounce) clearTimeout(selectionDebounce);
    selectionDebounce = setTimeout(() => {
      handleSelectionAfterEvent(e, allowFallback);
    }, 120);
  }

  ['keyup', 'selectionchange'].forEach((eventName) => {
    document.addEventListener(eventName, () => {
      scheduleSelectionHandle(null, true);
    });
  });

  document.addEventListener('dblclick', (e) => {
    setTimeout(() => {
      handleSelectionAfterEvent(e, true);
    }, 10);
  }, true);

  document.addEventListener('scroll', () => {
    if (isTopFrame) {
      hideBubble();
    } else {
      postToTop('docsHide');
    }
  }, true);
  window.addEventListener('blur', () => {
    if (isTopFrame) {
      hideBubble();
    } else {
      postToTop('docsHide');
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (isTopFrame) {
        hideBubble();
      } else {
        postToTop('docsHide');
      }
    }
  });

  function stripZeroWidth(str) {
    return str.replace(/[\u200B-\u200D\uFEFF]/g, '');
  }

  async function tryClipboardExtraction() {
    debugLog('[EXTRACT] Trying clipboard extraction');

    try {
      // Trigger copy command
      document.execCommand('copy');

      // Wait a bit for copy to complete
      await new Promise(resolve => setTimeout(resolve, 100));

      // Read from clipboard
      const clipboardText = await navigator.clipboard.readText();
      debugLog('[EXTRACT] Clipboard content:', clipboardText?.substring(0, 100));

      if (clipboardText && clipboardText.trim()) {
        const selectedWord = clipboardText.trim();
        const docId = getDocumentId();

        if (!docId) {
          return { word: selectedWord, context: selectedWord };
        }

        debugLog('[EXTRACT] Google Docs ID detected:', docId);

        const apiResult = await fetchGoogleDocContext(docId, selectedWord);
        if (!apiResult?.success) {
          debugLog('[EXTRACT] Google Docs API failed, using selected text:', apiResult?.error);
          return { word: selectedWord, context: selectedWord };
        }

        const scopedContext = apiResult.text || '';
        const context = scopedContext.trim() ? scopedContext : selectedWord;
        debugLog('[EXTRACT] ✓ Got scoped document context:', {
          word: selectedWord.substring(0, 50),
          contextLength: context.length,
          contextPreview: context.substring(0, 100)
        });

        return { word: selectedWord, context };
      }
    } catch (err) {
      debugLog('[EXTRACT] ❌ Clipboard read failed:', err);
    }

    return null;
  }

  function extractFromDOM() {
    if (!bubble) return;

    debugLog('[EXTRACT] extractFromDOM() called - checking cached data');

    // Check cached data from selection
    const bubbleWord = stripZeroWidth(bubble?.dataset?.selectedWord || '');
    const lastWord = stripZeroWidth(lastSelection.word || '');
    const word = bubbleWord || lastWord;

    debugLog('[EXTRACT] Cached data check:', {
      bubbleDatasetWord: bubbleWord?.substring(0, 50),
      lastSelectionWord: lastWord?.substring(0, 50),
      finalWord: word?.substring(0, 50)
    });

    if (!word) {
      debugLog('[EXTRACT] ❌ No cached word found');
      bubble.textContent = 'No text found';
      setTimeout(hideBubble, 1500);
      return;
    }

    debugLog('[EXTRACT] ✓ Word found in cache:', word.substring(0, 50));

    const context = stripZeroWidth(bubble?.dataset?.context || '') ||
      stripZeroWidth(lastSelection.context || '') ||
      word;

    debugLog('[EXTRACT] Final extraction result:', {
      word: word.substring(0, 50),
      context: context.substring(0, 100)
    });

    sendToBackend(word, context);
  }

  function sendToBackend(word, context) {
    if (!bubble) return;

    bubble.textContent = 'Sending...';
    const { url, domain } = getPageMeta();

    const payload = {
      method: 'dom',
      word: word,
      context: context || word,
      url,
      domain
    };

    debugLog('[BACKEND] Sending to backend:', {
      word: payload.word.substring(0, 50),
      context: payload.context.substring(0, 100),
      url: payload.url,
      domain: payload.domain,
      method: payload.method
    });

    chrome.runtime.sendMessage(
      {
        action: 'sendToBackend',
        payload
      },
      (response) => {
        if (chrome.runtime.lastError) {
          debugLog('[BACKEND] ❌ Chrome runtime error:', chrome.runtime.lastError);
          bubble.textContent = 'Extension error';
          setTimeout(hideBubble, 1500);
          return;
        }
        debugLog('[BACKEND] Response received:', response);
        if (!response || !response.success) {
          debugLog('[BACKEND] ❌ Backend returned failure:', response);
          bubble.textContent = 'Failed';
          setTimeout(hideBubble, 1500);
          return;
        }
        debugLog('[BACKEND] ✓ Successfully sent to backend');
        bubble.textContent = 'Sent!';
        setTimeout(hideBubble, 1200);
      }
    );
  }

  function sendToBackendRaw(payload, cb) {
    chrome.runtime.sendMessage(
      {
        action: 'sendToBackend',
        payload
      },
      (response) => {
        if (chrome.runtime.lastError) {
          cb?.({ success: false, error: chrome.runtime.lastError.message });
          return;
        }
        cb?.(response);
      }
    );
  }

  function requestExtractionFromFrame() {
    if (lastDocsSource && lastDocsSource !== window) {
      bubble.textContent = 'Sending...';
      debugLog('[IFRAME] Requesting extraction from iframe (lastDocsSource exists)');
      lastDocsSource.postMessage({ __mdly: true, type: 'docsExtract' }, '*');
      return true;
    }
    debugLog('[IFRAME] No iframe source available, cannot request extraction');
    return false;
  }

  if (bubble) {
    bubble.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();

      debugLog('[CLICK] Button clicked, inspecting all data sources:', {
        bubbleDatasetWord: bubble?.dataset?.selectedWord?.substring(0, 50),
        bubbleDatasetContext: bubble?.dataset?.context?.substring(0, 100),
        lastSelectionWord: lastSelection.word?.substring(0, 50),
        lastSelectionContext: lastSelection.context?.substring(0, 100),
        currentWindowSelection: window.getSelection()?.toString()?.substring(0, 50),
        lastDocsSource: lastDocsSource ? 'iframe present' : 'no iframe'
      });

      const cachedWord = stripZeroWidth(bubble?.dataset?.selectedWord || '') ||
        stripZeroWidth(lastSelection.word || '');
      const cachedContext = stripZeroWidth(bubble?.dataset?.context || '') ||
        stripZeroWidth(lastSelection.context || '');

      debugLog('[CLICK] After stripZeroWidth:', {
        cachedWord: cachedWord?.substring(0, 50),
        cachedContext: cachedContext?.substring(0, 100)
      });

      if (cachedWord) {
        debugLog('[CLICK] Using cached data, opening dictionary card');
        hideBubble();
        setDictionaryCardState({
          word: cachedWord,
          translation: '',
          status: 'Translating to Spanish...',
          context: cachedContext || cachedWord
        });
        sendToBackend(cachedWord, cachedContext || cachedWord);
        requestTranslation(cachedWord, cachedContext).then((result) => {
          if (!result || !result.success) {
            setDictionaryCardState({
              word: cachedWord,
              translation: '',
              status: 'Translation failed. Try again.',
              context: cachedContext || cachedWord
            });
            return;
          }
          setDictionaryCardState({
            word: cachedWord,
            translation: result.translation || '',
            status: '',
            context: cachedContext || cachedWord
          });
        });
        return;
      }

      debugLog('[CLICK] No cached data available for translation');
      hideBubble();
      setDictionaryCardState({
        word: '',
        translation: '',
        status: 'Select text to translate, then click Translate.',
        context: ''
      });
    });

    bubble.addEventListener('mouseenter', () => {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
    });

    bubble.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
  }

  if (isTopFrame) {
    window.addEventListener('message', (event) => {
      const data = event.data;
      if (!data || data.__mdly !== true) return;

      debugLog('[IFRAME] Top frame received message:', { type: data.type });

      if (data.type === 'docsSelection' && data.payload) {
        lastDocsSource = event.source;
        bubble.dataset.selectedWord = data.payload.word;
        bubble.dataset.context = data.payload.context || data.payload.word;
        lastSelection = {
          word: data.payload.word,
          context: data.payload.context || data.payload.word
        };
        debugLog('[IFRAME] Cached selection from iframe:', {
          word: data.payload.word?.substring(0, 50),
          context: (data.payload.context || '').substring(0, 100),
          bubbleDataset: {
            word: bubble.dataset.selectedWord?.substring(0, 50),
            context: bubble.dataset.context?.substring(0, 100)
          }
        });
        showBubbleAt(data.payload.x, data.payload.y);
        scheduleHide();
      } else if (data.type === 'docsExtractResult' && data.payload) {
        debugLog('[IFRAME] Received extraction result from iframe:', data.payload);
        if (!data.payload.success) {
          debugLog('[IFRAME] ❌ Iframe extraction failed:', data.payload.error);
          bubble.textContent = data.payload.error === 'no_selection' ? 'No text found' : 'Failed';
          setTimeout(hideBubble, 1500);
          return;
        }
        debugLog('[IFRAME] ✓ Iframe extraction succeeded');
        bubble.textContent = 'Sent!';
        setTimeout(hideBubble, 1200);
      } else if (data.type === 'docsShowFallback' && data.payload) {
        debugLog('[IFRAME] Showing fallback from iframe at:', data.payload);
        showBubbleAt(data.payload.x, data.payload.y);
        scheduleHide();
      } else if (data.type === 'docsHide') {
        debugLog('[IFRAME] Hiding bubble (message from iframe)');
        hideBubble();
      }
    });
  } else {
    window.addEventListener('message', (event) => {
      const data = event.data;
      if (!data || data.__mdly !== true) return;

      debugLog('[IFRAME] Iframe received message:', { type: data.type });

      if (data.type === 'docsExtract') {
        debugLog('[IFRAME] Extract request received in iframe');
        const sel = window.getSelection();
        let word = stripZeroWidth(sel?.toString().trim() || '') || stripZeroWidth(lastSelection.word || '');

        debugLog('[IFRAME] Iframe extraction state:', {
          selectionWord: sel?.toString()?.trim()?.substring(0, 50),
          lastSelectionWord: lastSelection.word?.substring(0, 50),
          finalWord: word?.substring(0, 50)
        });

        if (!word) {
          debugLog('[IFRAME] ❌ No word in iframe, sending failure to top');
          postToTop('docsExtractResult', { success: false, error: 'no_selection' });
          return;
        }

        let context = getSelectionContext(sel) ||
          stripZeroWidth(lastSelection.context || '') ||
          word;
        const { url, domain } = getPageMeta();

        debugLog('[IFRAME] Sending to backend from iframe:', {
          word: word.substring(0, 50),
          context: context.substring(0, 100),
          url,
          domain
        });

        sendToBackendRaw(
          {
            method: 'dom',
            word,
            context,
            url,
            domain
          },
          (response) => {
            debugLog('[IFRAME] Backend response in iframe:', response);
            postToTop('docsExtractResult', {
              success: !!response?.success,
              error: response?.error
            });
          }
        );
      }
    });
  }
}

if (!isGoogleDocs) {
  const debugEnabled = (() => {
    try {
      return localStorage.getItem('mdlyDebug') === '1';
    } catch (e) {
      return false;
    }
  })();
  const debugLog = (...args) => {
    if (debugEnabled) console.log('[MDLY DEBUG]', ...args);
  };

  let hideTimer = null;
  let lastSelection = { word: '', context: '' };
  let ocrPanel = null;
  let ocrTextEl = null;
  let ocrOnlyMode = false;
  let ocrContextText = '';

  function hideBubble() {
    if (!bubble) return;
    bubble.style.display = 'none';
    bubble.textContent = 'Translate';
  }

  function showBubbleAt(x, y) {
    if (!bubble) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    x = Math.max(8, Math.min(x, vw - 120));
    y = Math.max(8, Math.min(y, vh - 50));
    bubble.style.setProperty('left', `${x}px`, 'important');
    bubble.style.setProperty('top', `${y}px`, 'important');
    bubble.style.setProperty('display', 'block', 'important');
  }

  function scheduleHide() {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => hideBubble(), 4000);
  }

  function stripZeroWidth(str) {
    return str.replace(/[\u200B-\u200D\uFEFF]/g, '');
  }

  function getSelectionRect(sel) {
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    const rects = Array.from(range.getClientRects());
    const rect = rects.find((r) => r.width > 0 && r.height > 0) || range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;
    return rect;
  }

  function getPageMeta() {
    let domain = '';
    try {
      domain = new URL(window.location.href).hostname;
    } catch (e) {
      domain = window.location.hostname || '';
    }
    return { url: window.location.href, domain };
  }

  function ensureOcrPanel() {
    if (!isTopFrame) return null;
    if (!document.getElementById('mdly-ocr-style')) {
      const style = document.createElement('style');
      style.id = 'mdly-ocr-style';
      style.textContent = `
#mdly-ocr-panel {
  position: fixed;
  right: 24px;
  bottom: 24px;
  width: min(420px, 92vw);
  max-height: 38vh;
  border-radius: 14px;
  border: 1px solid #e5e7eb;
  background: #ffffff;
  box-shadow: 0 18px 40px rgba(15, 23, 42, 0.18);
  font-family: "Avenir Next", "Gill Sans", "Trebuchet MS", sans-serif;
  z-index: 2147483646;
  display: none;
}
#mdly-ocr-panel .mdly-ocr-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid #eef2f7;
}
#mdly-ocr-panel .mdly-ocr-title {
  font-weight: 700;
  color: #0f766e;
}
#mdly-ocr-panel .mdly-ocr-close {
  border: none;
  background: transparent;
  color: #64748b;
  font-size: 16px;
  cursor: pointer;
  padding: 2px 6px;
  line-height: 1;
}
#mdly-ocr-panel .mdly-ocr-body {
  padding: 12px;
  overflow: auto;
  max-height: calc(38vh - 44px);
  font-size: 13px;
  color: #1f2937;
  line-height: 1.5;
}
#mdly-ocr-panel .mdly-ocr-word {
  cursor: pointer;
  padding: 1px 2px;
  border-radius: 4px;
}
#mdly-ocr-panel .mdly-ocr-word:hover {
  background: #e0f2fe;
}
`;
      (document.head || document.documentElement).appendChild(style);
    }

    if (ocrPanel) return ocrPanel;
    const panel = document.createElement('div');
    panel.id = 'mdly-ocr-panel';
    panel.innerHTML = `
      <div class="mdly-ocr-header">
        <div class="mdly-ocr-title">OCR Context</div>
        <button class="mdly-ocr-close" type="button" aria-label="Close">x</button>
      </div>
      <div class="mdly-ocr-body" data-mdly-ocr-text></div>
    `;
    (document.body || document.documentElement).appendChild(panel);
    ocrPanel = panel;
    ocrTextEl = panel.querySelector('[data-mdly-ocr-text]');
    ocrTextEl?.addEventListener('click', (event) => {
      const target = event.target.closest('.mdly-ocr-word');
      if (target) {
        handleOcrWordClick(target);
      }
    });
    panel.querySelector('.mdly-ocr-close')?.addEventListener('click', () => {
      hideOcrContextPanel();
    });
    return panel;
  }

  function isWordToken(token) {
    return /^[\p{L}\p{N}']+$/u.test(token);
  }

  function renderOcrText(context) {
    if (!ocrTextEl) return;
    ocrTextEl.textContent = '';
    const tokens = context.match(/[\p{L}\p{N}']+|[^\p{L}\p{N}\s]+|\s+/gu) || [];
    tokens.forEach((token) => {
      if (/^\s+$/.test(token)) {
        ocrTextEl.appendChild(document.createTextNode(token));
        return;
      }
      if (isWordToken(token)) {
        const span = document.createElement('span');
        span.className = 'mdly-ocr-word';
        span.dataset.word = token;
        span.textContent = token;
        ocrTextEl.appendChild(span);
      } else {
        ocrTextEl.appendChild(document.createTextNode(token));
      }
    });
  }

  function handleOcrWordClick(target) {
    const word = target?.dataset?.word || target?.textContent?.trim();
    if (!word || !bubble) return;
    const rect = target.getBoundingClientRect();
    const x = rect.right + 8;
    const y = rect.top < 40 ? rect.bottom + 8 : rect.top - 30;
    bubble.dataset.selectedWord = word;
    bubble.dataset.context = ocrContextText || word;
    lastSelection = { word, context: ocrContextText || word };
    showBubbleAt(x, y);
    scheduleHide();
  }

  function showOcrContextPanelImpl(context) {
    const panel = ensureOcrPanel();
    if (!panel) return;
    ocrContextText = context || '';
    ocrOnlyMode = true;
    renderOcrText(ocrContextText);
    panel.style.display = 'block';
  }

  function hideOcrContextPanelImpl() {
    if (!ocrPanel) return;
    ocrPanel.style.display = 'none';
    ocrOnlyMode = false;
    ocrContextText = '';
  }

  showOcrContextPanel = showOcrContextPanelImpl;
  hideOcrContextPanel = hideOcrContextPanelImpl;

  function computeSelectionPayload(e) {
    if (ocrOnlyMode) return null;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;

    const selectedText = stripZeroWidth(sel.toString().trim());
    if (!selectedText) return null;

    const parentBlock = findParentBlock(sel.anchorNode);
    const context = stripZeroWidth(parentBlock?.innerText || parentBlock?.textContent || '') || selectedText;

    const rect = getSelectionRect(sel);
    let x, y;
    if (rect) {
      x = rect.right + 8;
      y = rect.top < 40 ? rect.bottom + 8 : rect.top - 30;
    } else if (e && typeof e.clientX === 'number') {
      x = e.clientX + 10;
      y = e.clientY - 40;
    } else {
      return null;
    }

    return {
      word: selectedText,
      context,
      x,
      y
    };
  }

  function handleSelectionEvent(e) {
    const payload = computeSelectionPayload(e);
    if (!payload || !bubble) return false;

    bubble.dataset.selectedWord = payload.word;
    bubble.dataset.context = payload.context;
    lastSelection = { word: payload.word, context: payload.context };
    showBubbleAt(payload.x, payload.y);
    scheduleHide();
    return true;
  }

  function sendToBackend(word, context) {
    const { url, domain } = getPageMeta();
    const payload = {
      method: 'dom',
      word,
      context: context || word,
      url,
      domain
    };
    chrome.runtime.sendMessage(
      { action: 'sendToBackend', payload },
      () => {}
    );
  }

  document.addEventListener('mouseup', (e) => {
    setTimeout(() => {
      handleSelectionEvent(e);
    }, 10);
  }, true);

  ['keyup', 'selectionchange'].forEach((eventName) => {
    document.addEventListener(eventName, (e) => {
      handleSelectionEvent(e);
    });
  });

  document.addEventListener('dblclick', (e) => {
    setTimeout(() => {
      handleSelectionEvent(e);
    }, 10);
  }, true);

  document.addEventListener('scroll', () => hideBubble(), true);
  window.addEventListener('blur', () => hideBubble());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideBubble();
  });

  if (bubble) {
    bubble.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();

      const cachedWord = stripZeroWidth(bubble?.dataset?.selectedWord || '') ||
        stripZeroWidth(lastSelection.word || '');
      const cachedContext = stripZeroWidth(bubble?.dataset?.context || '') ||
        stripZeroWidth(lastSelection.context || '');

      if (cachedWord) {
        hideBubble();
        setDictionaryCardState({
          word: cachedWord,
          translation: '',
          status: 'Translating to Spanish...',
          context: cachedContext || cachedWord
        });
        sendToBackend(cachedWord, cachedContext || cachedWord);
        requestTranslation(cachedWord, cachedContext).then((result) => {
          if (!result || !result.success) {
            setDictionaryCardState({
              word: cachedWord,
              translation: '',
              status: 'Translation failed. Try again.',
              context: cachedContext || cachedWord
            });
            return;
          }
          setDictionaryCardState({
            word: cachedWord,
            translation: result.translation || '',
            status: '',
            context: cachedContext || cachedWord
          });
        });
        return;
      }

      hideBubble();
      setDictionaryCardState({
        word: '',
        translation: '',
        status: 'Select text to translate, then click Translate.',
        context: ''
      });
    });

    bubble.addEventListener('mouseenter', () => {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
    });

    bubble.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
  }

  debugLog('[MDLY] Generic DOM overlay initialized.');
}

function extractSelection() {
  const sel = window.getSelection();
  const selectedText = sel.toString().trim();

  if (!selectedText) {
    return { success: false, error: 'no_selection' };
  }

  // Walk up to find containing block
  const parentBlock = findParentBlock(sel.anchorNode);
  const context = parentBlock?.innerText || parentBlock?.textContent || '';

  return {
    success: true,
    method: 'dom',
    word: selectedText,
    context: context,
    url: window.location.href,
    domain: window.location.hostname
  };
}

function findParentBlock(node) {
  const blockTags = ['P', 'DIV', 'ARTICLE', 'SECTION', 'LI', 'TD', 'BLOCKQUOTE', 'SPAN'];
  let current = node;

  while (current && current !== document.body) {
    if (current.nodeType === Node.ELEMENT_NODE && blockTags.includes(current.tagName)) {
      const text = current.innerText?.trim() || '';
      if (text.length > 20) {
        return current;
      }
    }
    current = current.parentNode;
  }
  return document.body;
}
