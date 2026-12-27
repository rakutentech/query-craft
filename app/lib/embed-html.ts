const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

// Converts markdown-like message content to HTML. The content is untrusted, so
// it is escaped first and only the tags added below reach the page.
export function renderMessageContentToHtml(content: string): string {
  let html = escapeHtml(content).replace(/```sql([\s\S]*?)```/g, (_match, sql: string) =>
    `<pre class="embed-sql"><code>${sql.trim()}</code></pre>`
  );
  // Bold (**text**)
  html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
  // Inline code (`code`)
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Newlines to <br>
  html = html.replace(/\n/g, '<br>');
  return html;
}
