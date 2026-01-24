document.addEventListener('DOMContentLoaded', async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.url) {
      showError('No active tab found.');
      return;
    }

    if (!tab.url.startsWith('http')) {
      showError('This page does not allow extraction. Try a normal website.');
      return;
    }

    const domain = new URL(tab.url).hostname;
    if (domain === 'docs.google.com' || domain.endsWith('.docs.google.com')) {
      showError('Google Docs: use the Translate bubble on the page.');
      return;
    }

    // Get extraction method for this domain
    const { method } = await chrome.runtime.sendMessage({
      action: 'getExtractionMethod',
      domain
    });

    if (method === 'dom') {
      extractViaDOM(tab);
    } else if (method === 'screenshot') {
      extractViaScreenshot(tab, domain);
    }
  } catch (err) {
    showError(`Startup error: ${err.message || err}`);
  }
});

async function extractViaDOM(tab) {
  // Ask content script to extract selection
  let result;
  try {
    result = await chrome.tabs.sendMessage(tab.id, { action: 'extract' });
  } catch (err) {
    showError('Content script not available. Refresh the page and try again.');
    return;
  }

  if (!result.success) {
    showError('Please select a word first');
    return;
  }

  // Send to backend (for caching/analytics)
  const response = await chrome.runtime.sendMessage({
    action: 'sendToBackend',
    payload: {
      method: 'dom',
      word: result.word,
      context: result.context,
      url: result.url,
      domain: result.domain
    }
  });

  showResult(response);
}

async function extractViaScreenshot(tab, domain) {
  showLoading('Capturing screen...');

  // Capture visible tab
  const { screenshot } = await chrome.runtime.sendMessage({
    action: 'captureScreenshot'
  });

  // Send to backend for OCR
  const response = await chrome.runtime.sendMessage({
    action: 'sendToBackend',
    payload: {
      method: 'screenshot',
      screenshot: screenshot,
      url: tab.url,
      domain: domain
    }
  });

  if (response?.success && response?.context) {
    chrome.tabs.sendMessage(tab.id, {
      action: 'showOcrContext',
      context: response.context
    });
  } else {
    chrome.tabs.sendMessage(tab.id, { action: 'clearOcrContext' });
  }

  clearResult();
}

function showResult(response) {
  // Update popup UI with extracted word/context
  document.getElementById('result').innerText = JSON.stringify(response, null, 2);
}

function showError(message) {
  document.getElementById('result').innerText = `Error: ${message}`;
}

function showLoading(message) {
  document.getElementById('result').innerText = message;
}

function clearResult() {
  document.getElementById('result').innerText = '';
}
