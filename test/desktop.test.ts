import assert from 'node:assert/strict';
import test from 'node:test';
import { isTauriRuntime } from '../src/desktop.ts';

test('isTauriRuntime returns true only when __TAURI_INTERNALS__ is present', () => {
  assert.equal(isTauriRuntime({}), false);
  assert.equal(isTauriRuntime({ __TAURI_INTERNALS__: undefined }), false);
  assert.equal(isTauriRuntime({ __TAURI_INTERNALS__: {} }), true);
});
