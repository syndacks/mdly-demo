import json
import os

# Default config - override via CONFIG_PATH env var or database
DEFAULT_CONFIG = {
    "snorkl.app": {"method": "screenshot"},
    "student.snorkl.app": {"method": "screenshot"},
    "boomlearning.com": {"method": "screenshot"},
    "wow.boomlearning.com": {"method": "screenshot"},
    "wayground.com": {"method": "screenshot"},
    "www.wayground.com": {"method": "screenshot"},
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
