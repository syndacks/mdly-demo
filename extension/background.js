const BACKEND_URL = 'http://localhost:8000';
let siteConfig = {};

// Fetch config on startup and periodically
chrome.runtime.onStartup.addListener(fetchConfig);
chrome.runtime.onInstalled.addListener(fetchConfig);
setInterval(fetchConfig, 5 * 60 * 1000); // Every 5 minutes

async function fetchConfig() {
  try {
    const response = await fetch(`${BACKEND_URL}/config`);
    siteConfig = await response.json();
    chrome.storage.local.set({ siteConfig });
  } catch (e) {
    // Fall back to cached config
    const cached = await chrome.storage.local.get('siteConfig');
    siteConfig = cached.siteConfig || { '*': { method: 'dom' } };
  }
}

function getMethodForDomain(domain) {
  // Check exact match first, then wildcard
  return siteConfig[domain]?.method || siteConfig['*']?.method || 'dom';
}

// Handle extraction requests from popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'getExtractionMethod') {
    const method = getMethodForDomain(request.domain);
    sendResponse({ method });
  }

  if (request.action === 'captureScreenshot') {
    chrome.tabs.captureVisibleTab(null, { format: 'png' }, (dataUrl) => {
      sendResponse({ screenshot: dataUrl });
    });
    return true; // Async
  }

  if (request.action === 'getGoogleDocsToken') {
    chrome.identity.getAuthToken({ interactive: true }, (token) => {
      sendResponse({ token });
    });
    return true; // Async
  }

  if (request.action === 'sendToBackend') {
    sendToBackend(request.payload).then(sendResponse);
    return true; // Async
  }

  return true;
});

async function sendToBackend(payload) {
  const startTime = Date.now();

  try {
    const response = await fetch(`${BACKEND_URL}/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const result = await response.json();

    // Log analytics
    logAnalytics({
      domain: payload.domain,
      method: payload.method,
      success: result.success,
      latency: Date.now() - startTime,
      cached: result.cached || false,
      unknownDomain: !siteConfig[payload.domain]
    });

    return result;
  } catch (e) {
    logAnalytics({
      domain: payload.domain,
      method: payload.method,
      success: false,
      latency: Date.now() - startTime,
      error: e.message
    });
    return { success: false, error: e.message };
  }
}

async function logAnalytics(event) {
  try {
    await fetch(`${BACKEND_URL}/analytics`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...event,
        timestamp: new Date().toISOString()
      })
    });
  } catch (e) {
    console.error('Analytics failed:', e);
  }
}
