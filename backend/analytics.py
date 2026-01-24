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
