/**
 * Minimal Markdown → HTML for the CMS-managed legal pages (/privacy,
 * /terms). Shared so the two pages can never drift.
 *
 * Output is semantic (no hardcoded text colours) and styled by
 * `.legal-body` in `src/styles/public.css`, so the legal copy stays legible
 * on the dark public theme on every viewport.
 *
 * Fixes preserved from earlier QA:
 *  - inline code renders as <code> (no literal backticks);
 *  - a body that starts with "# Title" produces no second <h1> under the
 *    page's own heading; any remaining "#" heading is demoted to <h2>.
 */

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Apply inline Markdown (code, bold, italic, links) to one line of text. */
function inlineMarkdown(text: string): string {
  let h = escapeHtml(text);

  // Park inline code behind placeholders so emphasis / link rules cannot
  // rewrite what is inside a code span.
  const codeSpans: string[] = [];
  h = h.replace(/`([^`\n]+)`/g, (_match, code: string) => {
    const token = `\u0000CODE${codeSpans.length}\u0000`;
    codeSpans.push(`<code>${code}</code>`);
    return token;
  });

  h = h.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  h = h.replace(/\*(.+?)\*/g, "<em>$1</em>");
  h = h.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    "<a href='$2' target='_blank' rel='noreferrer'>$1</a>",
  );

  return h.replace(/\u0000CODE(\d+)\u0000/g, (_match, index: string) => codeSpans[Number(index)] ?? "");
}

export function mdToHtml(md: string): string {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");

  // The page renders its own <h1>; drop the document's leading "# Title".
  let firstContent = 0;
  while (firstContent < lines.length && lines[firstContent].trim() === "") firstContent += 1;
  if (firstContent < lines.length && /^#\s+/.test(lines[firstContent].trim())) {
    lines.splice(firstContent, 1);
  }

  const blocks: string[] = [];
  let paragraph: string[] = [];
  let listItems: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push(`<p>${paragraph.map(inlineMarkdown).join("<br/>")}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (listItems.length === 0) return;
    blocks.push(`<ul>${listItems.map((item) => `<li>${inlineMarkdown(item)}</li>`).join("")}</ul>`);
    listItems = [];
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, "");
    const trimmed = line.trim();

    if (!trimmed) {
      flushAll();
      continue;
    }

    const heading = trimmed.match(/^(#{2,3})\s+(.+)$/);
    if (heading) {
      flushAll();
      const tag = heading[1].length === 2 ? "h2" : "h3";
      blocks.push(`<${tag}>${inlineMarkdown(heading[2])}</${tag}>`);
      continue;
    }

    // Any remaining "#" heading is demoted — never a second <h1>.
    if (/^#\s+/.test(trimmed)) {
      flushAll();
      blocks.push(`<h2>${inlineMarkdown(trimmed.replace(/^#\s+/, ""))}</h2>`);
      continue;
    }

    const listItem = trimmed.match(/^(?:- |\* )(.+)$/);
    if (listItem) {
      flushParagraph();
      listItems.push(listItem[1]);
      continue;
    }

    flushList();
    paragraph.push(trimmed);
  }

  flushAll();
  return `<div class="legal-body">${blocks.join("")}</div>`;
}
