import fs from 'node:fs'
import { randomBytes } from 'node:crypto'

fs.mkdirSync('.gemas-local',{mode:0o700,recursive:true})
const key = () => randomBytes(32).toString('hex')
const file = '.gemas-local/local.env'
if (!fs.existsSync(file)) {
  fs.writeFileSync(file, 'LAB_DB_PASSWORD='+key()+'\nLAB_MASTER='+key()+'\nLAB_ADMIN='+key().slice(0,24)+'\n',{mode:0o600,flag:'wx'})
  console.log('Kata sandi Super Admin tersedia di .gemas-local/local.env (LAB_ADMIN)')
}
