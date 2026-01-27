import hashlib
import os
import re
from typing import Optional

import anthropic

from cache import get_cached, set_cached

_client = None


def _get_client():
    global _client
    if _client is None:
        api_key = os.environ.get("ANTHROPIC_API_KEY")
        if not api_key:
            return None
        _client = anthropic.Anthropic(api_key=api_key)
    return _client


def _clean_translation(text: str) -> str:
    if not text:
        return ""
    cleaned = text.strip().splitlines()[0].strip()
    cleaned = re.sub(r"^['\"]|['\"]$", "", cleaned)
    return cleaned.strip()

def _normalize_context(context: Optional[str]) -> str:
    if not context:
        return ""
    return " ".join(context.split()).strip()


async def translate_word(
    word: str,
    target_lang: str = "Spanish",
    context: Optional[str] = None
) -> dict:
    if not word or not word.strip():
        return {"success": False, "error": "missing_word"}

    normalized_word = word.strip()
    normalized_lang = (target_lang or "Spanish").strip()
    normalized_context = _normalize_context(context)
    cache_key = f"translate:{normalized_lang.lower()}:{normalized_word.lower()}"
    if normalized_context and normalized_context.lower() != normalized_word.lower():
        context_hash = hashlib.sha256(normalized_context.encode("utf-8")).hexdigest()[:12]
        cache_key = f"{cache_key}:{context_hash}"
    cached = get_cached(cache_key)
    if cached:
        return {
            "success": True,
            "word": word,
            "translation": cached.get("translation"),
            "cached": True
        }

    client = _get_client()
    if client is None:
        return {"success": False, "error": "missing_anthropic_api_key"}

    model = os.environ.get("ANTHROPIC_TRANSLATE_MODEL", "claude-3-5-haiku-20241022")
    prompt = (
        f"Translate the following word or short phrase into {normalized_lang}.\n"
        "If context is provided, use it to choose the best meaning.\n"
        "Return only the translation, no quotes, no extra text.\n"
        f"If the input is already {normalized_lang}, return it as-is.\n\n"
        f"Input: {normalized_word}"
    )
    if normalized_context and normalized_context.lower() != normalized_word.lower():
        context_snippet = normalized_context[:600]
        prompt = f"{prompt}\n\nContext: {context_snippet}"

    try:
        response = client.messages.create(
            model=model,
            max_tokens=64,
            temperature=0,
            messages=[{"role": "user", "content": prompt}],
        )
        text = response.content[0].text if response.content else ""
        translation = _clean_translation(text)
        if not translation:
            return {"success": False, "error": "empty_translation"}
        set_cached(
            cache_key,
            {"translation": translation},
            ttl=7 * 86400
        )
        return {
            "success": True,
            "word": word,
            "translation": translation,
            "cached": False
        }
    except Exception as exc:
        return {"success": False, "error": str(exc)}
