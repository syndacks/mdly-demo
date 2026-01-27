// Shared helpers and UI wiring for MDLY content scripts.
(() => {
  const MDLY = window.MDLY = window.MDLY || {};

  const frameInfo = window === window.top
    ? 'TOP FRAME'
    : `IFRAME (${window.frameElement?.className || 'unknown'})`;
  const frameEl = window.frameElement;
  const isDocsTextFrame = !!frameEl && (
    frameEl.classList?.contains('docs-texteventtarget-iframe') ||
    String(frameEl.className || '').includes('docs-texteventtarget-iframe')
  );

  MDLY.frameInfo = frameInfo;
  MDLY.isTopFrame = window === window.top;
  MDLY.frameEl = frameEl;
  MDLY.isDocsTextFrame = isDocsTextFrame;
  MDLY.isGoogleDocs = location.hostname === 'docs.google.com' ||
    location.hostname.endsWith('.docs.google.com') ||
    isDocsTextFrame;

  console.log(`[MDLY] Content script loaded in ${frameInfo}. Hostname:`, location.hostname);

  MDLY.createDebugLogger = (label) => {
    const debugEnabled = (() => {
      try {
        return localStorage.getItem('mdlyDebug') === '1';
      } catch (e) {
        return false;
      }
    })();
    const prefix = label ? `[MDLY ${label}]` : '[MDLY DEBUG]';
    return (...args) => {
      if (debugEnabled) console.log(prefix, ...args);
    };
  };

  MDLY.stripZeroWidth = (value) => {
    if (!value) return '';
    return String(value).replace(/[\u200B-\u200D\uFEFF]/g, '');
  };

  MDLY.getSelectionRect = (sel) => {
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    const rects = Array.from(range.getClientRects());
    const rect = rects.find((r) => r.width > 0 && r.height > 0) || range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;
    return rect;
  };

  MDLY.getPageMeta = ({ preferReferrer = false } = {}) => {
    const href = preferReferrer && document.referrer ? document.referrer : window.location.href;
    let domain = '';
    try {
      domain = new URL(href).hostname;
    } catch (e) {
      domain = window.location.hostname || '';
    }
    return { url: href, domain };
  };

  MDLY.findParentBlock = (node) => {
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
  };

  const bubble = MDLY.isTopFrame ? document.createElement('button') : null;
  MDLY.bubble = bubble;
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
    (document.body || document.documentElement).appendChild(bubble);
    console.log('[MDLY] Bubble created and attached to:', document.body ? 'body' : 'documentElement');
  }

  MDLY.hideBubble = () => {
    if (!bubble) return;
    bubble.style.display = 'none';
    bubble.textContent = 'Translate';
  };

  MDLY.showBubbleAt = (x, y) => {
    if (!bubble) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const clampedX = Math.max(8, Math.min(x, vw - 120));
    const clampedY = Math.max(8, Math.min(y, vh - 50));

    bubble.style.setProperty('left', `${clampedX}px`, 'important');
    bubble.style.setProperty('top', `${clampedY}px`, 'important');
    bubble.style.setProperty('display', 'block', 'important');
  };

  let dictionaryCard = null;
  let dictionaryCardParts = null;

  function ensureDictionaryCard() {
    if (!MDLY.isTopFrame) return null;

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

  MDLY.setDictionaryCardState = setDictionaryCardState;
  MDLY.hideDictionaryCard = hideDictionaryCard;

  MDLY.safeSendMessage = (payload, cb) => {
    if (!chrome?.runtime?.id) {
      cb?.({ success: false, error: 'runtime_unavailable' });
      return;
    }
    try {
      chrome.runtime.sendMessage(payload, (response) => {
        if (chrome.runtime.lastError) {
          cb?.({ success: false, error: chrome.runtime.lastError.message });
          return;
        }
        cb?.(response);
      });
    } catch (err) {
      cb?.({ success: false, error: err?.message || String(err) });
    }
  };

  MDLY.requestTranslation = (word, context) => {
    return new Promise((resolve) => {
      const payload = { action: 'translateWord', word, targetLang: 'Spanish' };
      const trimmedContext = typeof context === 'string' ? context.trim() : '';
      if (trimmedContext && trimmedContext !== word) {
        payload.context = trimmedContext.substring(0, 400);
      }
      MDLY.safeSendMessage(payload, (response) => {
        resolve(response || { success: false, error: 'empty_response' });
      });
    });
  };

  MDLY.runTranslationFlow = ({ getCachedSelection, sendToBackend, debugLog }) => {
    const selection = typeof getCachedSelection === 'function' ? getCachedSelection() : null;
    const word = selection?.word || '';
    const context = selection?.context || '';

    if (word) {
      debugLog?.('[CLICK] Using cached data, opening dictionary card');
      MDLY.hideBubble();
      MDLY.setDictionaryCardState({
        word,
        translation: '',
        status: 'Translating to Spanish...',
        context: context || word
      });
      sendToBackend?.(word, context || word);
      MDLY.requestTranslation(word, context).then((result) => {
        if (!result || !result.success) {
          MDLY.setDictionaryCardState({
            word,
            translation: '',
            status: 'Translation failed. Try again.',
            context: context || word
          });
          return;
        }
        MDLY.setDictionaryCardState({
          word,
          translation: result.translation || '',
          status: '',
          context: context || word
        });
      });
      return;
    }

    debugLog?.('[CLICK] No cached data available for translation');
    MDLY.hideBubble();
    MDLY.setDictionaryCardState({
      word: '',
      translation: '',
      status: 'Select text to translate, then click Translate.',
      context: ''
    });
  };

  MDLY.showOcrContextPanel = null;
  MDLY.hideOcrContextPanel = null;
  MDLY.extractSelection = () => ({ success: false, error: 'extract_not_ready' });

  chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    if (request.action === 'extract') {
      const result = typeof MDLY.extractSelection === 'function'
        ? MDLY.extractSelection()
        : { success: false, error: 'extract_not_ready' };
      sendResponse(result);
    }
    if (request.action === 'showOcrContext') {
      const { context } = request || {};
      if (!MDLY.isGoogleDocs && MDLY.isTopFrame && context && typeof MDLY.showOcrContextPanel === 'function') {
        MDLY.showOcrContextPanel(context);
      }
      sendResponse({ success: true });
    }
    if (request.action === 'clearOcrContext') {
      if (!MDLY.isGoogleDocs && MDLY.isTopFrame && typeof MDLY.hideOcrContextPanel === 'function') {
        MDLY.hideOcrContextPanel();
      }
      sendResponse({ success: true });
    }
    return true;
  });
})();
