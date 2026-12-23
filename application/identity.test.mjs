import test from 'node:test'
import assert from 'node:assert/strict'
import {identify} from './extension/identify.mjs'
test('exact job binding strips unrelated data', () => {
  assert.equal(identify('https://job-boards.greenhouse.io/demo/jobs/42?token=secret').key,'greenhouse/us/demo/42')
  assert.equal(identify('https://boards.greenhouse.io.fake.example/demo/jobs/42'),undefined)
})
