import { test } from 'node:test'
import assert from 'node:assert/strict'
import { safeType } from '../src/services/attachment.ts'

test('only allowlisted attachment types can be previewed', () => {
  for (const type of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', '', 'application/javascript']) {
    assert.equal(safeType(type), 'application/octet-stream')
  }
  assert.equal(safeType(' IMAGE/PNG ; charset=utf-8'), 'image/png')
  assert.equal(safeType('audio/webm;codecs=opus'), 'audio/webm')
  assert.equal(safeType('application/pdf'), 'application/pdf')
  assert.equal(safeType('image/png;text/html'), 'image/png')
})
