// Listen for extraction requests from popup/background
chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request.action === 'extract') {
    const result = extractSelection();
    sendResponse(result);
  }
  return true; // Keep channel open for async
});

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

if (isGoogleDocs) {
  console.log(`[MDLY] Initializing Google Docs overlay in ${frameInfo}...`);
  const isTopFrame = window === window.top;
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
  const bubble = isTopFrame ? document.createElement('button') : null;
  if (bubble) {
    bubble.id = 'mdly-dig-deeper';
    bubble.type = 'button';
    bubble.textContent = 'Dig deeper';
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

  let hideTimer = null;
  let lastMouseX = null;
  let lastMouseY = null;
  let isMouseDown = false;
  let didDrag = false;
  let dragStart = { x: 0, y: 0 };
  let lastSelection = { word: '', context: '' };
  let lastDocsSource = null;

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
    bubble.textContent = 'Dig deeper';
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

  function fetchGoogleDocContext(docId) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(
        { action: 'fetchGoogleDoc', docId },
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
    // Small delay to let selectionchange fire first so the selection is established
    setTimeout(() => {
      handleSelectionAfterEvent(e, didDrag);
    }, 10);
  }, true);

  ['keyup', 'selectionchange'].forEach((eventName) => {
    document.addEventListener(eventName, () => {
      handleSelectionAfterEvent(null, true);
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

        const apiResult = await fetchGoogleDocContext(docId);
        if (!apiResult?.success) {
          debugLog('[EXTRACT] Google Docs API failed, using selected text:', apiResult?.error);
          return { word: selectedWord, context: selectedWord };
        }

        const fullDocumentText = apiResult.text || '';
        const context = fullDocumentText.trim() ? fullDocumentText : selectedWord;
        debugLog('[EXTRACT] ✓ Got full document context:', {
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
        debugLog('[CLICK] Using cached data, sending to backend');
        sendToBackend(cachedWord, cachedContext || cachedWord);
        return;
      }

      debugLog('[CLICK] No cached data, attempting extraction');
      if (!requestExtractionFromFrame()) {
        debugLog('[CLICK] No iframe extraction available, extracting from DOM');
        extractFromDOM();
      }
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
