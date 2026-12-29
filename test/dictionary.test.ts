import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearDictionaryCache,
  lookupWord,
  normalizeLookupWord,
  parseDictionaryApiResponse,
} from '../src/dictionary.ts';

test('normalizeLookupWord strips punctuation, extracts first token, and lowercases', () => {
  assert.equal(normalizeLookupWord('  “Chiaroscuro,”  '), 'chiaroscuro');
  assert.equal(normalizeLookupWord('well-worn leather'), 'well-worn');
  assert.equal(normalizeLookupWord('   ...  '), '');
});

test('parseDictionaryApiResponse extracts word, phonetic, meanings, examples, and synonyms', () => {
  const payload = [
    {
      word: 'vellum',
      phonetics: [{ text: '' }, { text: '/ˈvɛləm/' }],
      meanings: [
        {
          partOfSpeech: 'noun',
          definitions: [
            {
              definition: 'Fine parchment made originally from the skin of a calf.',
              example: 'The manuscript was bound in vellum.',
              synonyms: ['parchment', 'skin'],
            },
          ],
        },
      ],
    },
  ];
  const parsed = parseDictionaryApiResponse('vellum', payload);
  assert.ok(parsed);
  assert.equal(parsed.word, 'vellum');
  assert.equal(parsed.phonetic, '/ˈvɛləm/');
  assert.equal(parsed.meanings.length, 1);
  assert.equal(parsed.meanings[0].partOfSpeech, 'noun');
  assert.equal(parsed.meanings[0].definitions[0].example, 'The manuscript was bound in vellum.');
  assert.deepEqual(parsed.meanings[0].definitions[0].synonyms, ['parchment', 'skin']);
  assert.equal(parseDictionaryApiResponse('x', []), null);
});

test('lookupWord caches results, handles 404 not-found, and handles offline errors', async () => {
  clearDictionaryCache();
  let calls = 0;
  const okFetch = (async () => {
    calls++;
    return new Response(
      JSON.stringify([
        {
          word: 'patina',
          phonetic: '/pəˈtiːnə/',
          meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A surface sheen produced by age.' }] }],
        },
      ]),
      { status: 200 },
    );
  }) as typeof fetch;

  const first = await lookupWord('Patina!', okFetch);
  assert.equal(first.ok, true);
  assert.equal(first.ok && first.cached, false);
  const second = await lookupWord('patina', okFetch);
  assert.equal(second.ok, true);
  assert.equal(second.ok && second.cached, true);
  assert.equal(calls, 1);

  const notFound = await lookupWord('zzzznotaword', (async () => new Response('', { status: 404 })) as typeof fetch);
  assert.equal(notFound.ok, false);
  assert.equal(!notFound.ok && notFound.reason, 'not-found');

  const offline = await lookupWord('folio', (async () => {
    throw new Error('network down');
  }) as typeof fetch);
  assert.equal(offline.ok, false);
  assert.equal(!offline.ok && offline.reason, 'offline');
});
