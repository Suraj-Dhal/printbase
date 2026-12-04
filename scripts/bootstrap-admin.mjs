import { randomUUID, webcrypto } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'

const prompt=createInterface({input:stdin,output:stdout})
const email=(await prompt.question('Initial super admin email: ')).trim().toLowerCase()
const fullName=(await prompt.question('Full name: ')).trim()
prompt.close()
const password=process.env.PRINTBASE_ADMIN_PASSWORD
if(!email.includes('@')||!fullName||!password||password.length<12){
 console.error('Provide a valid email, name, and PRINTBASE_ADMIN_PASSWORD with at least 12 characters.')
 process.exit(1)
}
const salt=webcrypto.getRandomValues(new Uint8Array(16))
const key=await webcrypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits'])
const bits=await webcrypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt,iterations:100_000},key,256)
const hash=`pbkdf2$100000$${Buffer.from(salt).toString('base64')}$${Buffer.from(bits).toString('base64')}`
const quote=value=>`'${value.replaceAll("'","''")}'`
const sql=`INSERT INTO users(id,email,password_hash,full_name,role,status) SELECT ${quote(randomUUID())},${quote(email)},${quote(hash)},${quote(fullName)},'super_admin','active' WHERE NOT EXISTS(SELECT 1 FROM users WHERE role='super_admin');`
const databaseTarget=process.argv.includes('--local')?'--local':'--remote'
try {
 const output=execFileSync('npx',['wrangler','d1','execute','printbase',databaseTarget,'--command',sql],{encoding:'utf8',stdio:['ignore','pipe','pipe']})
 console.log(output)
 console.log('If this was the first platform account, sign in at https://printbase.in/login.')
} catch(error) {
 console.error(error.stderr?.toString()||'Could not create the initial account. Confirm that migrations are applied and Wrangler is authenticated.')
 process.exit(1)
}
