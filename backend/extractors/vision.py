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
  \"word\": \"the highlighted/selected word or phrase\",
  \"context\": \"the surrounding sentence or paragraph\"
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
        raise NotImplementedError("OpenAI vision extractor not implemented")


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
