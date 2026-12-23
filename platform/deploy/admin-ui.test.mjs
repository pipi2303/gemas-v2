import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

test('Super Admin login and session cleanup reference existing UI elements',()=>{
  const read=name=>readFileSync(new URL('../ui/'+name,import.meta.url),'utf8')
  const ids=new Set(Array.from(read('index.html').matchAll(/\bid="([^"]+)"/g),m=>m[1]))
  const references=Array.from(read('app.js').matchAll(/\$\('([\w-]+)'\)/g),m=>m[1])
  assert.ok(references.includes('loginCode'))
  assert.deepEqual(references.filter(id=>!ids.has(id)),[])
})
