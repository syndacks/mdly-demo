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

function extractDocumentParagraphs(documentContent) {
  if (!documentContent || !documentContent.body || !Array.isArray(documentContent.body.content)) {
    return [];
  }

  const paragraphs = [];

  const pushParagraph = (parts) => {
    const text = parts.join('');
    const compact = text.replace(/\s+/g, ' ').trim();
    if (compact) paragraphs.push(compact);
  };

  const walkElements = (elements) => {
    if (!Array.isArray(elements)) return;
    for (const element of elements) {
      if (element.paragraph) {
        const parts = [];
        const elems = element.paragraph.elements || [];
        for (const elem of elems) {
          if (elem.textRun && typeof elem.textRun.content === 'string') {
            parts.push(elem.textRun.content);
          }
        }
        pushParagraph(parts);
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
  return paragraphs;
}

function buildScopedContext(paragraphs, selection, options = {}) {
  const trimmed = (selection || '').trim();
  if (!trimmed) return { context: '', matchCount: 0 };

  const defaults = {
    maxSnippets: 3,
    maxParagraphChars: 350,
    windowChars: 120,
    maxTotalChars: 1200
  };
  const opts = { ...defaults, ...options };
  const query = trimmed;
  const isPhrase = /\s/.test(query);
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = isPhrase ? escaped : `\\b${escaped}\\b`;
  const matcher = new RegExp(pattern, 'i');

  const snippets = [];
  let matchCount = 0;
  let totalChars = 0;

  for (const paragraph of paragraphs || []) {
    if (!paragraph || !matcher.test(paragraph)) {
      continue;
    }

    matchCount += 1;
    let snippet = paragraph;

    if (snippet.length > opts.maxParagraphChars) {
      const match = matcher.exec(snippet);
      if (match) {
        const start = Math.max(0, match.index - opts.windowChars);
        const end = Math.min(snippet.length, match.index + match[0].length + opts.windowChars);
        snippet = snippet.slice(start, end);
        if (start > 0) snippet = `…${snippet}`;
        if (end < paragraph.length) snippet = `${snippet}…`;
      } else {
        snippet = `${snippet.slice(0, opts.maxParagraphChars - 1)}…`;
      }
    }

    if (totalChars + snippet.length > opts.maxTotalChars) {
      if (snippets.length === 0) {
        const hard = snippet.slice(0, Math.max(0, opts.maxTotalChars - 1));
        snippets.push(`${hard}…`);
      }
      break;
    }

    snippets.push(snippet);
    totalChars += snippet.length;

    if (snippets.length >= opts.maxSnippets) break;
  }

  return { context: snippets.join('\n\n'), matchCount };
}
