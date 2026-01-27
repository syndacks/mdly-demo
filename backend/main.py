import time
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI
from pydantic import BaseModel

# Load env before importing modules that read env vars at runtime.
_ROOT = Path(__file__).resolve().parents[1]
load_dotenv(_ROOT / ".env")
load_dotenv(Path(__file__).resolve().parent / ".env")

from extractors.vision import extract_via_vision
from extractors.google_docs import extract_via_google_docs
from cache import get_cached, set_cached
from config import get_site_config
from analytics import log_event
from translate import translate_word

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


class TranslateRequest(BaseModel):
    word: str
    targetLang: Optional[str] = "Spanish"
    context: Optional[str] = None


class TranslateResponse(BaseModel):
    success: bool
    word: Optional[str] = None
    translation: Optional[str] = None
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
        if result.get("success"):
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


@app.post("/translate", response_model=TranslateResponse)
async def translate(request: TranslateRequest):
    result = await translate_word(
        request.word,
        request.targetLang or "Spanish",
        request.context
    )
    return TranslateResponse(**result)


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
