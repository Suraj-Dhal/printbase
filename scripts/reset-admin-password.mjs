import { webcrypto } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'

const prompt = createInterface({ input: stdin, output: stdout })
const email = (await prompt.question('Superadmin email to reset: ')).trim().toLowerCase()
prompt.close()

const password = process.env.PRINTBASE_ADMIN_PASSWORD
if (!email.includes('@') || !password || password.length < 12 || password.length > 128) {
  console.error('Provide a valid email and PRINTBASE_ADMIN_PASSWORD between 12 and 128 characters.')
  process.exit(1)
}

const salt = webcrypto.getRandomValues(new Uint8Array(16))
const key = await webcrypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
const bits = await webcrypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100_000 }, key, 256)
const hash = `pbkdf2$100000$${Buffer.from(salt).toString('base64')}$${Buffer.from(bits).toString('base64')}`
const quote = value => `'${value.replaceAll("'", "''")}'`
const target = process.argv.includes('--local') ? '--local' : '--remote'
const sql = `UPDATE users SET password_hash=${quote(hash)},updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE email=${quote(email)} AND role='super_admin'; DELETE FROM sessions WHERE user_id=(SELECT id FROM users WHERE email=${quote(email)} AND role='super_admin');`

try {
  const output = execFileSync('npx', ['wrangler', 'd1', 'execute', 'printbase', target, '--command', sql], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  console.log(output)
  console.log('Password reset submitted. If no superadmin matched that email, no account was changed.')
} catch (error) {
  console.error(error.stderr?.toString() || 'Could not reset the password. Confirm migrations are applied and Wrangler is authenticated.')
  process.exit(1)
}
