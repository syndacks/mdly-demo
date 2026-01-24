// Listen for extraction requests from popup/background
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'extract') {
    const result = extractSelection();
    sendResponse(result);
  }
  return true; // Keep channel open for async
});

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
