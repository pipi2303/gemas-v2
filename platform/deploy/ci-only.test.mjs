import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

for (const file of ['deploy.yml','saas.yml']) {
  test(file+' keeps legacy deployment paths disabled',()=>{
    const yaml=readFileSync(new URL('../../.github/workflows/'+file,import.meta.url),'utf8')
    assert.match(yaml,/^  contents: read$/m)
    assert.match(yaml,/^    runs-on: ubuntu-latest$/m)
    assert.doesNotMatch(yaml,/PORTAINER|self-hosted|secrets\.|packages: write|docker push|build-push-action|run\.sh deploy|^  deploy:/im)
  })
}
