// Generic DOM selection handling + OCR context panel.
(() => {
  const MDLY = window.MDLY || {};
  if (MDLY.isGoogleDocs) return;

  const debugLog = MDLY.createDebugLogger('DOM');
  const bubble = MDLY.bubble;

  let hideTimer = null;
  let lastSelection = { word: '', context: '' };
  let ocrPanel = null;
  let ocrTextEl = null;
  let ocrOnlyMode = false;
  let ocrContextText = '';

  function scheduleHide() {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => MDLY.hideBubble(), 4000);
  }

  function ensureOcrPanel() {
    if (!MDLY.isTopFrame) return null;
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
      MDLY.hideOcrContextPanel();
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
    MDLY.showBubbleAt(x, y);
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

  MDLY.showOcrContextPanel = showOcrContextPanelImpl;
  MDLY.hideOcrContextPanel = hideOcrContextPanelImpl;

  function computeSelectionPayload(e) {
    if (ocrOnlyMode) return null;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;

    const selectedText = MDLY.stripZeroWidth(sel.toString().trim());
    if (!selectedText) return null;

    const parentBlock = MDLY.findParentBlock(sel.anchorNode);
    const context = MDLY.stripZeroWidth(parentBlock?.innerText || parentBlock?.textContent || '') || selectedText;

    const rect = MDLY.getSelectionRect(sel);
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
    MDLY.showBubbleAt(payload.x, payload.y);
    scheduleHide();
    return true;
  }

  function sendToBackend(word, context) {
    const { url, domain } = MDLY.getPageMeta({ preferReferrer: false });
    const payload = {
      method: 'dom',
      word,
      context: context || word,
      url,
      domain
    };
    MDLY.safeSendMessage(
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

  document.addEventListener('scroll', () => MDLY.hideBubble(), true);
  window.addEventListener('blur', () => MDLY.hideBubble());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') MDLY.hideBubble();
  });

  if (bubble) {
    bubble.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();

      MDLY.runTranslationFlow({
        sendToBackend,
        getCachedSelection: () => {
          const cachedWord = MDLY.stripZeroWidth(bubble?.dataset?.selectedWord || '') ||
            MDLY.stripZeroWidth(lastSelection.word || '');
          const cachedContext = MDLY.stripZeroWidth(bubble?.dataset?.context || '') ||
            MDLY.stripZeroWidth(lastSelection.context || '');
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

  MDLY.extractSelection = () => {
    const sel = window.getSelection();
    const selectedText = sel.toString().trim();

    if (!selectedText) {
      return { success: false, error: 'no_selection' };
    }

    const parentBlock = MDLY.findParentBlock(sel.anchorNode);
    const context = parentBlock?.innerText || parentBlock?.textContent || '';

    return {
      success: true,
      method: 'dom',
      word: selectedText,
      context: context,
      url: window.location.href,
      domain: window.location.hostname
    };
  };

  debugLog('[MDLY] Generic DOM overlay initialized.');
})();
