import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import { inlineScripts, scriptSyntaxProblems } from './pageScriptSyntax.mjs';

const page = (...scripts) => `<!doctype html>\n<html>\n<head><title>x</title></head>\n<body>\n<main id="app"></main>\n${scripts.join('\n')}\n</body>\n</html>`;

// What a model wrote on production (2026-12-17): the body of a function inside a string
// concatenation, every line still starting with the "+" of the lines around it.
const PLUS_INSIDE_FUNCTION = `<script>
function finalPage(qa) {
  app.innerHTML = '<select id="ageSelect">'
    +   '<option value="">请选择年龄段</option>'
    +   (qa.choices || []).map(function (c) {
    +     return '<option value="' + c.value + '">' + c.text + '</option>';
    +   }).join('')
    + '</select>';
}
</script>`;

describe('syntax check of a page\'s scripts', () => {
  it('finds nothing in the example page', () => {
    assert.deepEqual(scriptSyntaxProblems(buildExampleSite()), []);
  });

  it('names the page line and shows the line itself', () => {
    const [problem, ...rest] = scriptSyntaxProblems(page(PLUS_INSIDE_FUNCTION));
    assert.equal(rest.length, 0);
    assert.equal(problem.path, 'index.html');
    // 5 lines of page before the script tag, the error is on the script's 6th line.
    assert.equal(problem.line, 11);
    assert.match(problem.message, /syntax error at line 11 of the page/);
    assert.match(problem.message, /The line is: `\+ {5}return '<option value="' \+ c\.value/);
    assert.match(problem.message, /after the line: `\+ {3}\(qa\.choices \|\| \[\]\)\.map\(function \(c\) \{`/);
    assert.match(problem.message, /participants would see only the loading text/);
  });

  it('reads only what a browser runs as JavaScript', () => {
    const html = page(
      '<script type="application/json" id="sp-scheme">{ not json at all</script>',
      '<script type="text/template"><div>{{ name }}</div></script>',
      '<script src="https://cdn.example.org/lib.js"></script>',
      '<script>var ok = 1;</script>',
      '<script type="module">const data = await Promise.resolve(1); export {};</script>',
    );
    assert.equal(inlineScripts(html).length, 2);
    assert.deepEqual(scriptSyntaxProblems(html), []);
  });

  it('reports one error per broken script and leaves good ones alone', () => {
    const html = page('<script>var a = ;</script>', '<script>var fine = 2;</script>', '<script>function () {}</script>');
    const problems = scriptSyntaxProblems(html);
    assert.equal(problems.length, 2);
    assert.deepEqual(problems.map((p) => p.line), [6, 8]);
  });

  it('takes modern syntax and long lines', () => {
    const long = `var s = '${'x'.repeat(600)}' +;`;
    assert.deepEqual(scriptSyntaxProblems(page('<script>const f = async (a) => { for await (const x of a?.b ?? []) { x ||= 1n; } }; class A { #p = 1; static { A.q = 2; } }</script>')), []);
    const [problem] = scriptSyntaxProblems(page(`<script>${long}</script>`));
    assert.ok(problem.message.length < 700);
  });

  it('a script cut off before its end is a syntax error too', () => {
    const [problem] = scriptSyntaxProblems(page('<script>\nfunction start() {\n  go();\n</script>'));
    assert.match(problem.message, /syntax error/);
  });

  it('a page that ends inside a script (the answer stopped early) is reported as cut off', () => {
    const [problem] = scriptSyntaxProblems('<!doctype html><html><body><script>var a = 1;</script><script>\nfunction firstUnfinished() {\n  if (!val(\'day\') ||');
    assert.equal(problem.cutOff, true);
    assert.match(problem.message, /The page is cut off/);
    assert.match(problem.message, /if \(!val\('day'\) \|\|/);
    assert.deepEqual(scriptSyntaxProblems('<!doctype html><html><body><script>var a = 1;</script></body></html>'), []);
  });
});
