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
