'use strict';
// ════════════════════════════════════════════════════════════════════════
// FORM SNAPSHOT (v4.3.0, D39) — every input and select default in the markup,
// and every static id, read from an index.html. SUITE 57 compares the shipped
// file with docs/audit/v4.2.0-form-snapshot.json, taken from d216a88: a
// presentation release may move a field into a fold, never change its default
// or drop an id a harness, a saved profile or a case file reads.
//
//   git show d216a88:index.html | node docs/audit/form-snapshot.cjs d216a88 > docs/audit/v4.2.0-form-snapshot.json
// ════════════════════════════════════════════════════════════════════════
function formSnapshot(src) {
  const markup = src.slice(src.indexOf('<body'), src.indexOf('<script>'));
  const defaults = {};
  for (const m of markup.matchAll(/<input\b([^>]*)>/g)) {
    const a = m[1], id = (a.match(/\bid="([^"]+)"/) || [])[1];
    if (!id) continue;
    const type = (a.match(/\btype="([^"]+)"/) || [])[1] || 'text';
    if (type === 'checkbox' || type === 'radio') defaults[id] = /\bchecked\b/.test(a) ? 'checked' : 'unchecked';
    else defaults[id] = (a.match(/\bvalue="([^"]*)"/) || [, ''])[1];
  }
  for (const m of markup.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/g)) {
    const id = (m[1].match(/\bid="([^"]+)"/) || [])[1];
    if (!id) continue;
    const opts = [...m[2].matchAll(/<option\b([^>]*)>/g)];
    const sel = opts.find(o => /\bselected\b/.test(o[1])) || opts[0];
    defaults[id] = 'select:' + ((sel && (sel[1].match(/\bvalue="([^"]*)"/) || [])[1]) ?? '');
  }
  const ids = [...new Set([...markup.matchAll(/\bid="([^"$]+)"/g)].map(m => m[1]))];
  return { defaults, ids };
}
module.exports = { formSnapshot };

if (require.main === module) {
  const src = require('fs').readFileSync(0, 'utf8');
  const ref = process.argv[2] || 'unknown';
  const snap = formSnapshot(src);
  process.stdout.write(JSON.stringify(Object.assign({ ref, note: `Input-column snapshot of ${ref} for SUITE 57 (D39): every input and select default in the markup, and every static id. Regenerate with docs/audit/form-snapshot.cjs.` }, snap), null, 1) + '\n');
}
