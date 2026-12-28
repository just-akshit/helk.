import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { zip, unzip } from '../src/zip.ts';
import { unzip as epubUnzip } from '../src/type/markup.ts';
import { readEpubMeta } from '../src/type/epub.ts';

// Independent single-entry fixture, including methods the writer does not emit.
function archive(name: string, text: string, method = 8, zip64 = false): Blob {
  const filename = new TextEncoder().encode(name);
  const raw = new TextEncoder().encode(text);
  const data = method === 8 ? new Uint8Array(deflateRawSync(raw)) : raw;
  const local = new Uint8Array(30 + filename.length);
  const l = new DataView(local.buffer);
  l.setUint32(0, 0x04034b50, true);
  l.setUint16(8, method, true);
  l.setUint16(26, filename.length, true);
  local.set(filename, 30);
  const central = new Uint8Array(46 + filename.length + (zip64 ? 28 : 0));
  const c = new DataView(central.buffer);
  c.setUint32(0, 0x02014b50, true);
  c.setUint16(10, method, true);
  c.setUint32(20, zip64 ? 0xffffffff : data.length, true);
  c.setUint32(24, zip64 ? 0xffffffff : raw.length, true);
  c.setUint16(28, filename.length, true);
  c.setUint16(30, zip64 ? 28 : 0, true);
  central.set(filename, 46);
  if (zip64) {
    c.setUint32(42, 0xffffffff, true);
    const x = 46 + filename.length;
    c.setUint16(x, 1, true);
    c.setUint16(x + 2, 24, true);
    c.setBigUint64(x + 4, BigInt(raw.length), true);
    c.setBigUint64(x + 12, BigInt(data.length), true);
    c.setBigUint64(x + 20, 0n, true);
  }
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, 1, true);
  e.setUint16(10, 1, true);
  e.setUint32(12, central.length, true);
  e.setUint32(16, local.length + data.length, true);
  if (zip64) {
    const record = new Uint8Array(56);
    const r = new DataView(record.buffer);
    r.setUint32(0, 0x06064b50, true);
    r.setBigUint64(4, 44n, true);
    r.setBigUint64(40, BigInt(central.length), true);
    r.setBigUint64(48, BigInt(local.length + data.length), true);
    const locator = new Uint8Array(20);
    const v = new DataView(locator.buffer);
    v.setUint32(0, 0x07064b50, true);
    v.setBigUint64(8, BigInt(local.length + data.length + central.length), true);
    e.setUint32(12, 0xffffffff, true);
    e.setUint32(16, 0xffffffff, true);
    return new Blob([local, data, central, record, locator, end]);
  }
  return new Blob([local, data, central, end]);
}

test('stored archives preserve UTF-8 names, bytes, dates, CRC and awaited progress', async () => {
  const calls: number[] = [];
  const blob = await zip([
    { name: 'café.txt', blob: new Blob(['123456789']), date: new Date(2020, 0, 2, 3, 4, 6) },
    { name: 'empty', blob: new Blob() },
  ], async (i: number) => { await Promise.resolve(); calls.push(i); });
  assert.deepEqual(calls, [0, 1]);
  assert.equal(blob.type, 'application/zip');
  const v = new DataView(await blob.arrayBuffer());
  assert.equal(v.getUint32(14, true), 0xcbf43926);
  assert.equal(v.getUint16(10, true), (3 << 11) | (4 << 5) | 3);
  assert.equal(v.getUint16(12, true), (40 << 9) | (1 << 5) | 2);
  const files = await unzip(blob);
  assert.deepEqual([...files.keys()], ['café.txt', 'empty']);
  assert.equal(await files.get('café.txt')!.text(), '123456789');
  assert.equal(files.get('empty')!.size, 0);
  assert.equal((await unzip(await zip([]))).size, 0);
  const epub = epubUnzip(new Uint8Array(await blob.arrayBuffer()));
  assert.equal(await epub.text('CAFÉ.TXT'), '123456789');
});

test('reads raw deflate and ZIP64 entry extras, skips directories and unknown methods', async () => {
  for (const large of [false, true]) {
    const files = await unzip(archive('chapter.txt', 'Compressed chapter café', 8, large));
    assert.equal(await files.get('chapter.txt')!.text(), 'Compressed chapter café');
  }
  assert.equal((await unzip(archive('folder/', '', 0))).size, 0);
  assert.equal((await unzip(archive('unknown', 'data', 99))).size, 0);
});

test('rejects missing end records, malformed local offsets and progress failures', async () => {
  await assert.rejects(unzip(new Blob(['not an archive'])), /not a ZIP file/);
  const bytes = new Uint8Array(await archive('x', 'data', 0).arrayBuffer());
  new DataView(bytes.buffer).setUint32(31 + 4 + 42, 0xffffff00, true);
  await assert.rejects(unzip(new Blob([bytes])), RangeError);
  const corrupt = new Uint8Array(await archive('x', 'broken deflate').arrayBuffer());
  corrupt.fill(0xff, 31, 36);
  await assert.rejects(unzip(new Blob([corrupt])));
  const failure = new Error('stop');
  await assert.rejects(zip([{ name: 'x', blob: new Blob() }], () => { throw failure; }), (e: unknown) => e === failure);
});

test('generated EPUB archives reach the metadata importer', async () => {
  const blob = await zip([
    { name: 'META-INF/container.xml', blob: new Blob(['<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>']) },
    { name: 'book.opf', blob: new Blob(['<package><metadata><title>Synthetic Book</title><creator>Test Author</creator><language>en</language></metadata><manifest/><spine/></package>']) },
  ]);
  const meta = await readEpubMeta(new Uint8Array(await blob.arrayBuffer()));
  assert.equal(meta.title, 'Synthetic Book');
  assert.equal(meta.author, 'Test Author');
});
