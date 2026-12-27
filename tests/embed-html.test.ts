import test from "node:test";
import assert from "node:assert/strict";
import { renderMessageContentToHtml } from "../app/lib/embed-html";

test("escapes HTML in message text", () => {
  const html = renderMessageContentToHtml(`<img src=x onerror="alert(1)"> & 'x'`);
  assert.equal(html, "&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;x&#39;");
});

test("escapes HTML inside SQL blocks once", () => {
  const html = renderMessageContentToHtml("```sql\nselect 1 < 2 -- </code><script>\n```");
  assert.equal(
    html,
    '<pre class="embed-sql"><code>select 1 &lt; 2 -- &lt;/code&gt;&lt;script&gt;</code></pre>'
  );
});

test("still formats bold, inline code and newlines", () => {
  assert.equal(renderMessageContentToHtml("**a**\n`b`"), "<strong>a</strong><br><code>b</code>");
});
