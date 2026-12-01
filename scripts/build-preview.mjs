// Builds one self-contained page (sample data, no AWS) for trying the app on a phone.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const out = process.argv[2] || join(root, 'dist', 'preview.html');
const js = ['web/js/core.js', 'web/js/service.js', 'web/js/prompt.js', 'web/js/mock-api.js', 'web/js/app.js']
  .map((p) => `<script>\n${read(p).replace(/<\/script/gi, '<\\/script')}\n</script>`).join('\n');
const html = `<title>Family Calendar Preview</title>
<meta name="claude:viewport-fit-sides" content="cover">
<style>
${read('web/styles.css')}
</style>
<div id="app" class="app" aria-live="polite"></div>
<div id="sheet-root"></div>
<div id="toasts" class="toasts" aria-live="assertive"></div>
${js}
`;
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log('wrote', out, (html.length / 1024).toFixed(0) + ' KB');
