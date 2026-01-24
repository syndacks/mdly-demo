async function fetchDocumentContent(documentId, authToken) {
  if (!documentId) {
    return { success: false, error: 'missing_document_id' };
  }
  if (!authToken) {
    return { success: false, error: 'missing_auth_token' };
  }

  const url = `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`;
  let response;
  try {
    response = await fetch(url, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
  } catch (err) {
    return { success: false, error: err?.message || String(err) };
  }

  let payload = null;
  let fallbackText = null;
  try {
    payload = await response.json();
  } catch (err) {
    try {
      fallbackText = await response.text();
    } catch (textErr) {
      fallbackText = null;
    }
  }

  if (!response.ok) {
    const errorMessage =
      payload?.error?.message ||
      fallbackText ||
      `HTTP ${response.status}`;
    return { success: false, status: response.status, error: errorMessage };
  }

  return { success: true, document: payload };
}

function extractAllDocumentText(documentContent) {
  if (!documentContent || !documentContent.body || !Array.isArray(documentContent.body.content)) {
    return '';
  }

  const parts = [];
  const pushText = (value) => {
    if (value) parts.push(value);
  };

  const walkElements = (elements) => {
    if (!Array.isArray(elements)) return;
    for (const element of elements) {
      if (element.paragraph) {
        const elems = element.paragraph.elements || [];
        for (const elem of elems) {
          if (elem.textRun && typeof elem.textRun.content === 'string') {
            pushText(elem.textRun.content);
          }
        }
      } else if (element.table) {
        const rows = element.table.tableRows || [];
        for (const row of rows) {
          const cells = row.tableCells || [];
          for (const cell of cells) {
            walkElements(cell.content || []);
          }
        }
      } else if (element.tableOfContents) {
        walkElements(element.tableOfContents.content || []);
      }
    }
  };

  walkElements(documentContent.body.content);
  return parts.join('');
}
