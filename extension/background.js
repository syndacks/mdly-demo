importScripts('auth.js', 'google-docs-api.js');

const BACKEND_URL = 'http://localhost:8000';
const DEFAULT_SITE_CONFIG = {
  'snorkl.app': { method: 'screenshot' },
  'student.snorkl.app': { method: 'screenshot' },
  'boomlearning.com': { method: 'screenshot' },
  'wow.boomlearning.com': { method: 'screenshot' },
  'wayground.com': { method: 'screenshot' },
  'www.wayground.com': { method: 'screenshot' },
  '*': { method: 'dom' }
};
let siteConfig = { ...DEFAULT_SITE_CONFIG };

// Fetch config on startup and periodically
chrome.runtime.onStartup.addListener(fetchConfig);
chrome.runtime.onInstalled.addListener(fetchConfig);
setInterval(fetchConfig, 5 * 60 * 1000); // Every 5 minutes

async function fetchConfig() {
  try {
    const response = await fetch(`${BACKEND_URL}/config`);
    const remoteConfig = await response.json();
    siteConfig = { ...DEFAULT_SITE_CONFIG, ...remoteConfig };
    chrome.storage.local.set({ siteConfig });
  } catch (e) {
    // Fall back to cached config
    const cached = await chrome.storage.local.get('siteConfig');
    siteConfig = { ...DEFAULT_SITE_CONFIG, ...(cached.siteConfig || {}) };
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

  if (request.action === 'fetchGoogleDoc') {
    fetchGoogleDocContext(request.docId, request.selectedText).then(sendResponse);
    return true; // Async
  }

  if (request.action === 'captureScreenshot') {
    chrome.tabs.captureVisibleTab(null, { format: 'png' }, (dataUrl) => {
      sendResponse({ screenshot: dataUrl });
    });
    return true; // Async
  }

  if (request.action === 'sendToBackend') {
    sendToBackend(request.payload).then(sendResponse);
    return true; // Async
  }

  if (request.action === 'translateWord') {
    translateWord(request.word, request.targetLang, request.context).then(sendResponse);
    return true; // Async
  }

  return true;
});

async function fetchGoogleDocContext(docId, selectedText) {
  if (!docId) {
    return { success: false, error: 'missing_doc_id' };
  }

  let authResult = await getAuthToken({ interactive: true });
  if (!authResult?.token) {
    return { success: false, error: authResult?.error || 'auth_failed' };
  }

  let docResult = await fetchDocumentContent(docId, authResult.token);
  if (!docResult.success && docResult.status === 401) {
    await removeCachedAuthToken(authResult.token);
    authResult = await getAuthToken({ interactive: true });
    if (!authResult?.token) {
      return { success: false, error: authResult?.error || 'auth_failed' };
    }
    docResult = await fetchDocumentContent(docId, authResult.token);
  }

  if (!docResult.success) {
    return { success: false, error: docResult.error || 'docs_api_failed' };
  }

  const paragraphs = extractDocumentParagraphs(docResult.document);
  const scoped = buildScopedContext(paragraphs, selectedText);
  const text = scoped.context || '';
  return { success: true, text, matchCount: scoped.matchCount };
}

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

async function translateWord(word, targetLang, context) {
  try {
    const response = await fetch(`${BACKEND_URL}/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        word,
        targetLang: targetLang || 'Spanish',
        context: context || ''
      })
    });
    return await response.json();
  } catch (e) {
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
