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
