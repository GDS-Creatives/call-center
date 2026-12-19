/**
 * Minimal Markdown → HTML for the CMS-managed legal pages (/privacy,
 * /terms). Shared so the two pages can never drift.
 *
 * Fixes from the 2026-12-20 visual QA:
 *  - inline code was not supported, so `cc_device_id` rendered with its
 *    literal backticks — inline code spans now become <code> elements;
 *  - a body that starts with "# Title" produced a SECOND <h1> under the
 *    page's own heading — the leading document title is dropped and any
 *    remaining "#" heading is demoted to <h2> (one <h1> per page).
 */

const INLINE_CODE_STYLE =
  "font-family:var(--mono);font-size:13px;padding:1px 5px;border-radius:4px;background:rgba(124,58,237,0.12);color:inherit";

export function mdToHtml(md: string): string {
  // Escape first — everything below only ever runs on escaped text.
  let h = md.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  // Inline code first, parked behind placeholders so emphasis / link rules
  // can never rewrite what is inside a code span.
  const codeSpans: string[] = [];
  h = h.replace(/`([^`\n]+)`/g, (_match, code: string) => {
    const token = `\u0000CODE${codeSpans.length}\u0000`;
    codeSpans.push(`<code style='${INLINE_CODE_STYLE}'>${code}</code>`);
    return token;
  });

  // The page renders its own <h1>; drop the document's leading "# Title".
  h = h.replace(/^\s*#\s+[^\n]*(\r?\n|$)/, "");

  h = h.replace(/^### (.+)$/gm, "<h3 style='font-size:15px;font-weight:700;margin:14px 0 8px'>$1</h3>");
  h = h.replace(/^## (.+)$/gm, "<h2 style='font-size:18px;font-weight:800;margin:16px 0 10px'>$1</h2>");
  // Any remaining "#" heading is demoted — never a second <h1>.
  h = h.replace(/^# (.+)$/gm, "<h2 style='font-size:18px;font-weight:800;margin:16px 0 10px'>$1</h2>");
  h = h.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  h = h.replace(/\*(.+?)\*/g, "<em>$1</em>");
  h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "<a href='$2' target='_blank' rel='noreferrer' style='color:#7C3AED'>$1</a>");
  h = h.replace(/^(?:- |\* )(.+)$/gm, "<li style='margin-left:18px;list-style:disc'>$1</li>");
  h = h.replace(/(<li[^>]*>.*<\/li>)/gs, "<ul style='margin:8px 0'>$1</ul>");
  h = h.replace(/\n{2,}/g, "</p><p style='margin:8px 0;line-height:1.7'>");
  h = h.replace(/\n/g, "<br/>");

  // Restore the code spans verbatim (their contents were escaped up front).
  h = h.replace(/\u0000CODE(\d+)\u0000/g, (_match, index: string) => codeSpans[Number(index)] ?? "");

  return `<div style='font-size:14px;line-height:1.7;color:#6B7280'><p style='margin:8px 0;line-height:1.7'>${h}</p></div>`;
}
