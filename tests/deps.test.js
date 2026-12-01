// Lambda's Node 22 can't require() an ES-module-only package, even though newer Node can.
// Every runtime dependency must load with plain require().
const test = require('node:test');
const assert = require('node:assert');
const pkg = require('../package.json');
const fs = require('fs');
const path = require('path');

test('runtime dependencies are loadable with require()', () => {
  for (const name of Object.keys(pkg.dependencies)) {
    const p = path.join(__dirname, '..', 'node_modules', name, 'package.json');
    if (!fs.existsSync(p)) continue; // not installed in this checkout
    const dep = JSON.parse(fs.readFileSync(p, 'utf8'));
    const exp = dep.exports && (dep.exports['.'] || dep.exports);
    const hasRequire = exp && typeof exp === 'object' && ('require' in exp || 'default' in exp && dep.type !== 'module');
    assert.ok(dep.type !== 'module' || hasRequire, name + ' is ES-module only; pick a version with a CommonJS build');
  }
});
