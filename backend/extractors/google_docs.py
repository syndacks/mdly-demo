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
