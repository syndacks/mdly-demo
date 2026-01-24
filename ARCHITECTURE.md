# Medley Content Extraction - Architecture

## Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                        Chrome Extension                          │
├─────────────────────────────────────────────────────────────────┤
│  popup.js          │  content.js           │  background.js     │
│  - User clicks     │  - DOM extraction     │  - Service worker  │
│  - Shows result    │  - Selection capture  │  - API calls       │
│                    │  - Screenshot trigger │  - Config cache    │
└─────────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌─────────────────────────────────────────────────────────────────┐
│                        Python Backend                            │
├─────────────────────────────────────────────────────────────────┤
│  /extract          │  /config              │  /analytics        │
│  - Route by method │  - Return site rules  │  - Log events      │
│  - Vision OCR      │                       │                    │
│  - Google Docs API │                       │                    │
│  - Cache check     │                       │                    │
└─────────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌─────────────────────────────────────────────────────────────────┐
│                        External Services                         │
├─────────────────────────────────────────────────────────────────┤
│  Vision Model API     │  Google Docs API    │  Redis (cache)    │
│  (abstracted)         │                     │                   │
└─────────────────────────────────────────────────────────────────┘
```

---

## Extension

### manifest.json

```json
{
  "manifest_version": 3,
  "name": "Medley Content Extraction",
  "version": "1.0.0",
  "permissions": [
    "activeTab",
    "storage",
    "identity"
  ],
  "host_permissions": [
    "https://docs.google.com/*",
    "https://YOUR_BACKEND_URL/*"
  ],
  "oauth2": {
    "client_id": "YOUR_CLIENT_ID.apps.googleusercontent.com",
    "scopes": [
      "https://www.googleapis.com/auth/documents.readonly"
    ]
  },
  "background": {
    "service_worker": "background.js"
  },
  "content_scripts": [
    {
      "matches": ["<all_urls>"],
      "js": ["content.js"]
    }
  ],
  "action": {
    "default_popup": "popup.html"
  }
}
```

### content.js

Injected into every page. Handles DOM extraction and screenshot triggers.

```javascript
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
```

### background.js

Service worker. Manages config, routes extraction methods, handles API calls.

```javascript
const BACKEND_URL = 'https://your-backend.com';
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
```

### popup.js

User interface. Triggers extraction based on site method.

```javascript
document.addEventListener('DOMContentLoaded', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const domain = new URL(tab.url).hostname;
  
  // Get extraction method for this domain
  const { method } = await chrome.runtime.sendMessage({ 
    action: 'getExtractionMethod', 
    domain 
  });
  
  if (method === 'dom') {
    extractViaDOM(tab);
  } else if (method === 'screenshot') {
    extractViaScreenshot(tab, domain);
  } else if (method === 'google-docs-api') {
    extractViaGoogleDocs(tab);
  }
});

async function extractViaDOM(tab) {
  // Ask content script to extract selection
  const result = await chrome.tabs.sendMessage(tab.id, { action: 'extract' });
  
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
  
  showResult(response);
}

async function extractViaGoogleDocs(tab) {
  showLoading('Fetching document...');
  
  // Extract doc ID from URL
  const docIdMatch = tab.url.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (!docIdMatch) {
    showError('Could not find document ID');
    return;
  }
  const docId = docIdMatch[1];
  
  // Get auth token
  const { token } = await chrome.runtime.sendMessage({ 
    action: 'getGoogleDocsToken' 
  });
  
  // Send to backend
  const response = await chrome.runtime.sendMessage({
    action: 'sendToBackend',
    payload: {
      method: 'google-docs-api',
      docId: docId,
      token: token,
      url: tab.url,
      domain: 'docs.google.com'
    }
  });
  
  showResult(response);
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
```

---

## Backend

### main.py

FastAPI application with extraction routing.

```python
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from typing import Optional
import time

from extractors.vision import extract_via_vision
from extractors.google_docs import extract_via_google_docs
from cache import get_cached, set_cached
from config import get_site_config
from analytics import log_event

app = FastAPI()


class ExtractionRequest(BaseModel):
    method: str
    domain: str
    url: str
    word: Optional[str] = None
    context: Optional[str] = None
    screenshot: Optional[str] = None  # Base64
    docId: Optional[str] = None
    token: Optional[str] = None


class ExtractionResponse(BaseModel):
    success: bool
    word: Optional[str] = None
    context: Optional[str] = None
    cached: bool = False
    error: Optional[str] = None


@app.post("/extract", response_model=ExtractionResponse)
async def extract(request: ExtractionRequest):
    start_time = time.time()
    
    # For DOM method, check cache first
    if request.method == "dom" and request.word:
        cache_key = f"{request.word}:{request.url}"
        cached = get_cached(cache_key)
        if cached:
            return ExtractionResponse(
                success=True,
                word=cached["word"],
                context=cached["context"],
                cached=True
            )
        
        # DOM extraction already done client-side, just cache and return
        set_cached(cache_key, {"word": request.word, "context": request.context})
        return ExtractionResponse(
            success=True,
            word=request.word,
            context=request.context,
            cached=False
        )
    
    # Screenshot OCR
    if request.method == "screenshot":
        result = await extract_via_vision(request.screenshot)
        if result["success"]:
            # Cache by URL (not word, since we extracted from image)
            cache_key = f"screenshot:{request.url}"
            set_cached(cache_key, result)
        return ExtractionResponse(**result)
    
    # Google Docs API
    if request.method == "google-docs-api":
        result = await extract_via_google_docs(request.docId, request.token)
        return ExtractionResponse(**result)
    
    return ExtractionResponse(success=False, error="Unknown extraction method")


@app.get("/config")
async def config():
    return get_site_config()


class AnalyticsEvent(BaseModel):
    domain: str
    method: str
    success: bool
    latency: int
    cached: bool = False
    unknownDomain: bool = False
    error: Optional[str] = None
    timestamp: str


@app.post("/analytics")
async def analytics(event: AnalyticsEvent):
    log_event(event.dict())
    return {"status": "ok"}
```

### extractors/vision.py

Abstracted vision model for screenshot OCR.

```python
import os
import base64
from abc import ABC, abstractmethod

# Abstract interface - swap implementations without changing calling code
class VisionExtractor(ABC):
    @abstractmethod
    async def extract(self, image_base64: str) -> dict:
        pass


class ClaudeVisionExtractor(VisionExtractor):
    def __init__(self):
        import anthropic
        self.client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])
    
    async def extract(self, image_base64: str) -> dict:
        # Strip data URL prefix if present
        if image_base64.startswith("data:"):
            image_base64 = image_base64.split(",")[1]
        
        response = self.client.messages.create(
            model="claude-sonnet-4-20250514",
            max_tokens=1024,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": "image/png",
                                "data": image_base64
                            }
                        },
                        {
                            "type": "text",
                            "text": """Extract educational content from this screenshot.

Focus on:
1. Any highlighted or underlined text (this is what the student selected)
2. The sentence or paragraph containing the highlighted text
3. If no highlight is visible, extract the main educational content

Return JSON:
{
  "word": "the highlighted/selected word or phrase",
  "context": "the surrounding sentence or paragraph"
}

If you cannot identify highlighted text, set word to null and extract the main visible text as context."""
                        }
                    ]
                }
            ]
        )
        
        # Parse response
        try:
            import json
            content = response.content[0].text
            # Handle markdown code blocks
            if "```json" in content:
                content = content.split("```json")[1].split("```")[0]
            elif "```" in content:
                content = content.split("```")[1].split("```")[0]
            
            data = json.loads(content.strip())
            return {
                "success": True,
                "word": data.get("word"),
                "context": data.get("context")
            }
        except Exception as e:
            return {"success": False, "error": str(e)}


class OpenAIVisionExtractor(VisionExtractor):
    def __init__(self):
        from openai import OpenAI
        self.client = OpenAI(api_key=os.environ["OPENAI_API_KEY"])
    
    async def extract(self, image_base64: str) -> dict:
        # Similar implementation with GPT-4V
        pass


# Factory function - configure via environment
def get_vision_extractor() -> VisionExtractor:
    provider = os.environ.get("VISION_PROVIDER", "claude")
    if provider == "claude":
        return ClaudeVisionExtractor()
    elif provider == "openai":
        return OpenAIVisionExtractor()
    else:
        raise ValueError(f"Unknown vision provider: {provider}")


# Module-level instance
_extractor = None

async def extract_via_vision(image_base64: str) -> dict:
    global _extractor
    if _extractor is None:
        _extractor = get_vision_extractor()
    return await _extractor.extract(image_base64)
```

### extractors/google_docs.py

Google Docs API extraction.

```python
import httpx


async def extract_via_google_docs(doc_id: str, token: str) -> dict:
    """
    Fetch document content via Google Docs API.
    Token is provided by the extension via chrome.identity.getAuthToken()
    """
    url = f"https://docs.googleapis.com/v1/documents/{doc_id}"
    
    async with httpx.AsyncClient() as client:
        response = await client.get(
            url,
            headers={"Authorization": f"Bearer {token}"}
        )
        
        if response.status_code != 200:
            return {
                "success": False,
                "error": f"Google Docs API error: {response.status_code}"
            }
        
        doc = response.json()
        
        # Extract text from document body
        text = extract_text_from_doc(doc)
        
        return {
            "success": True,
            "word": None,  # User didn't select specific word
            "context": text
        }


def extract_text_from_doc(doc: dict) -> str:
    """
    Walk the document structure and extract all text.
    Google Docs API returns nested content structure.
    """
    text_parts = []
    
    body = doc.get("body", {})
    content = body.get("content", [])
    
    for element in content:
        if "paragraph" in element:
            paragraph = element["paragraph"]
            for elem in paragraph.get("elements", []):
                if "textRun" in elem:
                    text_parts.append(elem["textRun"].get("content", ""))
        
        elif "table" in element:
            # Handle tables
            table = element["table"]
            for row in table.get("tableRows", []):
                for cell in row.get("tableCells", []):
                    for cell_content in cell.get("content", []):
                        if "paragraph" in cell_content:
                            for elem in cell_content["paragraph"].get("elements", []):
                                if "textRun" in elem:
                                    text_parts.append(elem["textRun"].get("content", ""))
    
    return "".join(text_parts)
```

### config.py

Site rules configuration.

```python
import json
import os

# Default config - override via CONFIG_PATH env var or database
DEFAULT_CONFIG = {
    "docs.google.com": {"method": "google-docs-api"},
    "snorkl.app": {"method": "screenshot"},
    "student.snorkl.app": {"method": "screenshot"},
    "boomlearning.com": {"method": "screenshot"},
    "wow.boomlearning.com": {"method": "screenshot"},
    "*": {"method": "dom"}
}


def get_site_config() -> dict:
    """
    Return site configuration.
    For now, static dict. Later: load from database/S3 for dynamic updates.
    """
    config_path = os.environ.get("CONFIG_PATH")
    
    if config_path and os.path.exists(config_path):
        with open(config_path) as f:
            return json.load(f)
    
    return DEFAULT_CONFIG


def update_site_config(domain: str, method: str):
    """
    Update config for a domain.
    For now, just updates in-memory. Later: persist to database/S3.
    """
    # TODO: Implement persistence
    pass
```

### cache.py

Simple caching layer.

```python
import os
import json
import redis
from typing import Optional

# Redis connection - falls back to in-memory dict for local dev
_redis_client = None
_memory_cache = {}


def get_redis():
    global _redis_client
    if _redis_client is None:
        redis_url = os.environ.get("REDIS_URL")
        if redis_url:
            _redis_client = redis.from_url(redis_url)
        else:
            _redis_client = None
    return _redis_client


def get_cached(key: str) -> Optional[dict]:
    """Get cached extraction result."""
    client = get_redis()
    
    if client:
        value = client.get(key)
        if value:
            return json.loads(value)
    else:
        return _memory_cache.get(key)
    
    return None


def set_cached(key: str, value: dict, ttl: int = 86400):
    """Cache extraction result. Default TTL: 24 hours."""
    client = get_redis()
    
    if client:
        client.setex(key, ttl, json.dumps(value))
    else:
        _memory_cache[key] = value
```

### analytics.py

Event logging.

```python
import os
import json
from datetime import datetime

# For now, append to file. Later: send to analytics service.
LOG_PATH = os.environ.get("ANALYTICS_LOG_PATH", "analytics.jsonl")


def log_event(event: dict):
    """
    Log extraction event.
    
    Events include:
    - domain: Site domain
    - method: dom | screenshot | google-docs-api
    - success: bool
    - latency: ms
    - cached: bool
    - unknownDomain: bool (flag for sites not in config)
    - error: optional error message
    - timestamp: ISO timestamp
    """
    event["logged_at"] = datetime.utcnow().isoformat()
    
    with open(LOG_PATH, "a") as f:
        f.write(json.dumps(event) + "\n")
    
    # Flag unknown domains for review
    if event.get("unknownDomain") and not event.get("success"):
        flag_for_review(event["domain"])


def flag_for_review(domain: str):
    """
    Mark domain for manual review.
    Later: send alert, add to queue, etc.
    """
    review_path = os.environ.get("REVIEW_LOG_PATH", "domains_to_review.txt")
    with open(review_path, "a") as f:
        f.write(f"{datetime.utcnow().isoformat()} {domain}\n")
```

---

## Tests

### tests/test_extraction.py

Basic test harness for known sites.

```python
import pytest
from playwright.async_api import async_playwright

# Known good extractions for regression testing
TEST_CASES = [
    {
        "url": "https://www.timeforkids.com/g56/clever-canines/",
        "method": "dom",
        "expected_contains": "dogs"  # Page should contain this word
    },
    {
        "url": "https://kidshealth.org/en/kids/bee.html",
        "method": "dom",
        "expected_contains": "bee"
    },
]


@pytest.mark.asyncio
async def test_dom_extraction():
    """Test that DOM extraction still works on known sites."""
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page()
        
        for case in TEST_CASES:
            if case["method"] != "dom":
                continue
            
            await page.goto(case["url"])
            
            # Run Readability
            content = await page.evaluate("""
                () => {
                    // Simplified extraction for testing
                    const article = document.querySelector('article') || document.body;
                    return article.innerText;
                }
            """)
            
            assert case["expected_contains"].lower() in content.lower(), \
                f"Expected '{case['expected_contains']}' in content from {case['url']}"
        
        await browser.close()


@pytest.mark.asyncio  
async def test_config_endpoint():
    """Test that config endpoint returns valid structure."""
    import httpx
    
    async with httpx.AsyncClient() as client:
        response = await client.get("http://localhost:8000/config")
        assert response.status_code == 200
        
        config = response.json()
        assert "*" in config  # Default must exist
        assert config["*"]["method"] == "dom"
```

### Running tests

```bash
# Install test dependencies
pip install pytest pytest-asyncio playwright
playwright install chromium

# Run tests
pytest tests/ -v
```

---

## Deployment notes

### Environment variables

```bash
# Backend
ANTHROPIC_API_KEY=sk-...       # For Claude vision
OPENAI_API_KEY=sk-...          # For GPT-4V (if using)
VISION_PROVIDER=claude         # claude | openai
REDIS_URL=redis://localhost    # Optional, falls back to memory
CONFIG_PATH=/path/to/config.json  # Optional, falls back to default
ANALYTICS_LOG_PATH=analytics.jsonl

# Extension (set in code or via build)
BACKEND_URL=https://your-backend.com
```

### Google Cloud setup (for Docs API)

1. Create project in Google Cloud Console
2. Enable Google Docs API
3. Create OAuth 2.0 credentials (Chrome extension type)
4. Add client ID to manifest.json
5. Add authorized domains

---

## Future considerations

1. **Per-school config overrides** - Different districts may need different rules
2. **Batch analytics export** - For dashboard/reporting
3. **Selection tracking in Google Docs** - Currently extracts full doc; could integrate with Docs selection API
4. **Offline queue** - Store failed extractions for retry
5. **Rate limiting** - Protect vision API from abuse
