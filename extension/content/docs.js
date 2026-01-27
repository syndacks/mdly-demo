// Google Docs selection handling + iframe coordination.
(() => {
  const MDLY = window.MDLY || {};
  if (!MDLY.isGoogleDocs) return;

  const debugLog = MDLY.createDebugLogger('DOCS');
  const bubble = MDLY.bubble;

  debugLog(`[MDLY] Initializing Google Docs overlay in ${MDLY.frameInfo}...`);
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
  let selectionDebounce = null;
  let lastMouseUpAt = 0;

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

  function scheduleHide() {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => MDLY.hideBubble(), 4000);
  }

  function showFallbackAt(x, y) {
    if (MDLY.isTopFrame) {
      MDLY.showBubbleAt(x, y);
    } else {
      postToTop('docsShowFallback', { x, y });
    }
  }

  function getSelectionContext(sel) {
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    const baseNode = range.commonAncestorContainer;
    const baseEl = baseNode?.nodeType === Node.ELEMENT_NODE ? baseNode : baseNode?.parentElement;
    if (!baseEl) return null;

    return MDLY.stripZeroWidth(baseEl.textContent || baseEl.innerText || '').trim();
  }

  function postToTop(type, payload) {
    if (MDLY.isTopFrame) return;
    window.top.postMessage({ __mdly: true, type, payload }, '*');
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
      MDLY.safeSendMessage(
        { action: 'fetchGoogleDoc', docId, selectedText },
        (response) => {
          resolve(response || { success: false, error: 'empty_response' });
        }
      );
    });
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

    const selectedText = MDLY.stripZeroWidth(sel.toString().trim());
    let context;

    if (selectedText) {
      context = getSelectionContext(sel) || selectedText;
      debugLog('[SELECTION] Text extracted from selection API:', {
        word: selectedText.substring(0, 50),
        context: context?.substring(0, 100)
      });
    } else {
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

    const rect = MDLY.getSelectionRect(sel);
    let x, y;

    if (rect) {
      x = rect.right + 8;
      y = rect.top < 40 ? rect.bottom + 8 : rect.top - 30;
      debugLog('[SELECTION] Using selection rect for position:', { x, y });
    } else if ((e && typeof e.clientX === 'number') || lastMouseX !== null) {
      x = (e && typeof e.clientX === 'number' ? e.clientX : lastMouseX) + 10;
      y = (e && typeof e.clientY === 'number' ? e.clientY : lastMouseY) - 40;
      debugLog('[SELECTION] Using mouse position for bubble:', { x, y });
    } else {
      debugLog('[SELECTION] No position available, returning null');
      return null;
    }

    if (!MDLY.isTopFrame && MDLY.frameEl?.getBoundingClientRect) {
      const frameRect = MDLY.frameEl.getBoundingClientRect();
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

    if (MDLY.isTopFrame && bubble) {
      bubble.dataset.selectedWord = payload.word;
      bubble.dataset.context = payload.context;
      debugLog('[CACHE] Cached to bubble.dataset:', {
        selectedWord: bubble.dataset.selectedWord?.substring(0, 50),
        context: bubble.dataset.context?.substring(0, 100),
        bubbleDisplayBefore: bubble.style.display
      });
      MDLY.showBubbleAt(payload.x, payload.y);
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

  async function handleSelectionAfterEvent(e, allowFallback) {
    const shown = handleSelectionEvent(e);
    if (shown && MDLY.isTopFrame) {
      debugLog('[SELECTION] Selection event handled successfully, scheduling hide');
      scheduleHide();
      return;
    }

    if (!shown && allowFallback) {
      debugLog('[SELECTION] Selection event failed, trying clipboard fallback extraction');

      const { domain } = MDLY.getPageMeta({ preferReferrer: !MDLY.isTopFrame });
      if (domain === 'docs.google.com') {
        debugLog('[SELECTION] Google Docs detected, trying clipboard extraction');
        const clipResult = await tryClipboardExtraction();
        if (clipResult && MDLY.isTopFrame && bubble) {
          lastSelection = { word: clipResult.word, context: clipResult.context };
          bubble.dataset.selectedWord = clipResult.word;
          bubble.dataset.context = clipResult.context;
          debugLog('[CACHE] Clipboard: cached to bubble.dataset and lastSelection:', {
            word: clipResult.word.substring(0, 50),
            context: clipResult.context?.substring(0, 100)
          });

          const fx = (e && typeof e.clientX === 'number' ? e.clientX : lastMouseX) + 8;
          const fy = (e && typeof e.clientY === 'number' ? e.clientY : lastMouseY) - 30;
          if (fx != null && fy != null) {
            debugLog('[SELECTION] Showing bubble at:', { x: fx, y: fy });
            showFallbackAt(fx, fy);
            if (MDLY.isTopFrame) scheduleHide();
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
    if (MDLY.isTopFrame) {
      MDLY.hideBubble();
    } else {
      postToTop('docsHide');
    }
  }, true);
  window.addEventListener('blur', () => {
    if (MDLY.isTopFrame) {
      MDLY.hideBubble();
    } else {
      postToTop('docsHide');
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (MDLY.isTopFrame) {
        MDLY.hideBubble();
      } else {
        postToTop('docsHide');
      }
    }
  });

  async function tryClipboardExtraction() {
    debugLog('[EXTRACT] Trying clipboard extraction');

    try {
      document.execCommand('copy');
      await new Promise(resolve => setTimeout(resolve, 100));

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

  function sendToBackend(word, context) {
    if (!bubble) return;

    bubble.textContent = 'Sending...';
    const { url, domain } = MDLY.getPageMeta({ preferReferrer: !MDLY.isTopFrame });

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

    MDLY.safeSendMessage(
      {
        action: 'sendToBackend',
        payload
      },
      (response) => {
        if (!response || response.success === false) {
          debugLog('[BACKEND] ❌ Backend returned failure:', response);
          bubble.textContent = 'Failed';
          setTimeout(MDLY.hideBubble, 1500);
          return;
        }
        debugLog('[BACKEND] ✓ Successfully sent to backend');
        bubble.textContent = 'Sent!';
        setTimeout(MDLY.hideBubble, 1200);
      }
    );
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
        currentWindowSelection: window.getSelection()?.toString()?.substring(0, 50)
      });

      MDLY.runTranslationFlow({
        debugLog,
        sendToBackend,
        getCachedSelection: () => {
          const cachedWord = MDLY.stripZeroWidth(bubble?.dataset?.selectedWord || '') ||
            MDLY.stripZeroWidth(lastSelection.word || '');
          const cachedContext = MDLY.stripZeroWidth(bubble?.dataset?.context || '') ||
            MDLY.stripZeroWidth(lastSelection.context || '');

          debugLog('[CLICK] After stripZeroWidth:', {
            cachedWord: cachedWord?.substring(0, 50),
            cachedContext: cachedContext?.substring(0, 100)
          });

          return { word: cachedWord, context: cachedContext };
        }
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

  if (MDLY.isTopFrame) {
    window.addEventListener('message', (event) => {
      const data = event.data;
      if (!data || data.__mdly !== true || !bubble) return;

      debugLog('[IFRAME] Top frame received message:', { type: data.type });

      if (data.type === 'docsSelection' && data.payload) {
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
        MDLY.showBubbleAt(data.payload.x, data.payload.y);
        scheduleHide();
      } else if (data.type === 'docsShowFallback' && data.payload) {
        debugLog('[IFRAME] Showing fallback from iframe at:', data.payload);
        MDLY.showBubbleAt(data.payload.x, data.payload.y);
        scheduleHide();
      } else if (data.type === 'docsHide') {
        debugLog('[IFRAME] Hiding bubble (message from iframe)');
        MDLY.hideBubble();
      }
    });
  }
})();
