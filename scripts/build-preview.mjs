// Builds one self-contained page (sample data, no AWS) for trying the app on a phone.
// Optional: --photos <folder> adds cover.jpg, jishu.jpg, bishu.jpg, kids.jpg, parents.jpg, sabrina.jpg
// from that folder. Keep family photos out of the repo; pass them in only when building a private preview.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const b64 = (p) => readFileSync(p).toString('base64');
const args = process.argv.slice(2);
const pi = args.indexOf('--photos');
const photoDir = pi >= 0 ? args.splice(pi, 2)[1] : null;
const out = args[0] || join(root, 'dist', 'preview.html');

const css = read('web/styles.css').replace(/url\("fonts\/([a-z]+)\.woff2"\)/g, (_, f) => `url("data:font/woff2;base64,${b64(join(root, 'web/fonts', f + '.woff2'))}")`);
const assets = { sabrina: 'data:image/svg+xml;base64,' + b64(join(root, 'web/img/avatar-sabrina.svg')) };
const photos = {};
if (photoDir) {
  for (const k of ['cover', 'jishu', 'bishu', 'kids', 'parents', 'sabrina']) {
    const f = join(photoDir, k + '.jpg');
    if (existsSync(f)) photos[k] = 'data:image/jpeg;base64,' + b64(f);
  }
}
const data = `<script>window.FC_ASSETS = ${JSON.stringify(assets)}; window.FC_PREVIEW_PHOTOS = ${JSON.stringify(photos)};</script>`;
const js = ['web/js/core.js', 'web/js/service.js', 'web/js/prompt.js', 'web/js/mock-api.js', 'web/js/app.js']
  .map((p) => `<script>\n${read(p).replace(/<\/script/gi, '<\\/script')}\n</script>`).join('\n');
const html = `<title>Family Calendar Preview</title>
<meta name="claude:viewport-fit-sides" content="cover">
<style>
${css}
</style>
<div id="app" class="app" aria-live="polite"></div>
<div id="sheet-root"></div>
<div id="toasts" class="toasts" aria-live="assertive"></div>
${data}
${js}
`;
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log('wrote', out, (html.length / 1024).toFixed(0) + ' KB', Object.keys(photos).length ? 'with photos: ' + Object.keys(photos).join(', ') : '');
