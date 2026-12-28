import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { all, one, parse, parseCss, plain, Styles, textOf, walk } from '../src/type/markup.ts';
import type { MarkupElement, MarkupNode } from '../src/type/markup.ts';

export const fixtures = [
  '',
  'e\u0301\x00 &Alpha; &#x1f642; &unknown;',
  '<p id="first">one<p>two<br>three</missing><li>a<li>b',
  '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY y "z">]><tei:TEI><tei:text><p n="1&gt;0">A<hi>B</hi>C</p></tei:text></tei:TEI>',
  '<div><!-- ignored --><![CDATA[<raw>&amp;]]><img src="a"/><span></span></div>',
  '<div><b>nested<i>italic</b>tail</i></div>',
  '<p title="unterminated>text',
  '<!-- unfinished',
  '<![CDATA[unfinished',
  '<style>p > b { font-weight: bold; }</style><script>a < b &amp;</script><p>end</p>',
  '<section class="outer"><p class="verse hot" id="target" style="font-style: italic" align="right">Grüße<br/>世界</p></section>',
];

export function describe(root: MarkupElement) {
  const visit = (node: MarkupNode): unknown => node.t !== undefined
    ? { t: node.t }
    : { tag: node.tag, a: node.a, kids: node.kids.map(visit) };
  return { tree: visit(root), text: textOf(root), tags: [...walk(root)].map(n => n.tag) };
}

// Captured from the pre-migration JavaScript parser, including malformed-input behavior.
const originalTrees: unknown[] = JSON.parse(readFileSync(new URL('./fixtures/markup-original.json', import.meta.url), 'utf8'));

for (const [i, source] of fixtures.entries()) test(`markup tree fixture ${i}: links and traversal`, () => {
  const root = parse(source);
  assert.deepEqual(describe(root), originalTrees[i]);
  assert.equal(root.up, null);
  const visit = (parent: MarkupElement) => {
    for (const child of parent.kids) {
      assert.equal(child.up, parent);
      if (child.t === undefined) visit(child);
      else assert.equal(Object.hasOwn(child, 'tag'), false);
    }
  };
  visit(root);
  assert.equal(one(root, 'p'), all(root, 'p')[0] || null);
  assert.equal([...walk(root)].includes(root), false);
});

test('malformed implicit closures, text and Unicode retain parser semantics', () => {
  const root = parse(fixtures[2]);
  assert.deepEqual(root.kids.map(n => n.tag), ['p', 'p']);
  assert.equal(textOf(root), 'onetwo threeab');
  assert.equal(textOf(parse(fixtures[1])), 'é Α 🙂 &unknown;');
  assert.equal(plain('&#0; &#1114112; &eacute; &sigmaf; &zwj;'), '  é ς ');
  assert.equal(textOf(parse(fixtures[4])), '<raw>&amp;');
  assert.equal(textOf(parse('')), '');
});

test('styles preserve specificity, ancestor matching and mutable cache identity', () => {
  const root = parse(fixtures[10]);
  const p = one(root, 'p')!;
  const styles = new Styles();
  styles.add(parseCss('p {font-weight:normal} .outer .verse {font-weight:bold} #target {text-align:center} .hot {font-size:12PX} p:hover {display:none}'));
  const css = styles.of(p);
  assert.deepEqual(css, { 'font-weight': 'bold', 'font-size': '12px', 'text-align': 'right', 'font-style': 'italic' });
  assert.deepEqual(p.cls, ['verse', 'hot']);
  assert.deepEqual(one(root, 'section')!.cls, ['outer']);
  assert.equal(p.css, css);
  Object.assign(css, { display: 'block' });
  p.a.style = 'display:none';
  styles.add(parseCss('#target {font-weight:normal}'));
  assert.equal(styles.of(p), css);
  assert.equal(styles.of(p).display, 'block');
});

// Lightweight wrappers supplied by the EPUB and TEI importers remain accepted.
test('helpers accept synthetic importer wrappers without parsed-tree metadata', () => {
  const tree = parse('<root><p>text</p></root>');
  assert.equal(one({ kids: tree.kids }, 'p')?.tag, 'p');
  assert.equal(textOf({ kids: [{ t: 'plain' }, { tag: 'br', kids: [] }, { t: 'text' }] }), 'plain text');
});
