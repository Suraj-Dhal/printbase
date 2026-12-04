import { deleteCookie, getCookie, getRequestHeader, setCookie, setResponseHeader } from '@tanstack/react-start/server'
import { bindings } from './cloudflare.server'

const COOKIE_NAME = '__Host-printbase_session'
const ITERATIONS = 100_000
const encoder = new TextEncoder()
function toBase64(bytes: Uint8Array) { return btoa(String.fromCharCode(...bytes)) }
function fromBase64(value: string) { return Uint8Array.from(atob(value), c => c.charCodeAt(0)) }
export async function hashSecret(secret: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, key, 256)
  return `pbkdf2$${ITERATIONS}$${toBase64(salt)}$${toBase64(new Uint8Array(bits))}`
}
export async function verifySecret(secret: string, stored: string) {
  const [algorithm, rounds, saltText, hashText] = stored.split('$')
  if (algorithm !== 'pbkdf2' || !rounds || !saltText || !hashText) return false
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(saltText), iterations: Number(rounds) }, key, 256)
  const actual = new Uint8Array(bits), expected = fromBase64(hashText)
  return actual.length === expected.length && actual.reduce((same, byte, i) => same | (byte ^ expected[i]), 0) === 0
}
export async function digest(value: string) {
  const result = await crypto.subtle.digest('SHA-256', encoder.encode(value))
  return Array.from(new Uint8Array(result), b => b.toString(16).padStart(2, '0')).join('')
}
export async function consumeAttempt(scope:string,limit:number){
  const ip=getRequestHeader('cf-connecting-ip')||'unknown',minute=Math.floor(Date.now()/60000),key=await digest(`${scope}:${ip}`)
  const row=await bindings.DB.prepare(`INSERT INTO public_rate_limits(scope_hash,window_minute,request_count) VALUES(?,?,1)
    ON CONFLICT(scope_hash) DO UPDATE SET request_count=CASE WHEN window_minute=excluded.window_minute THEN request_count+1 ELSE 1 END,window_minute=excluded.window_minute RETURNING request_count`).bind(key,minute).first<{request_count:number}>()
  if(!row||row.request_count>limit)throw new Error('Too many attempts. Wait a minute and try again.')
}
export function newToken() { return toBase64(crypto.getRandomValues(new Uint8Array(32))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','') }
export type SessionUser = { id: string; email: string; fullName: string; role: 'super_admin'|'agent'|'shopkeeper'; shopId: string|null; shopStatus: string|null }
export async function currentUser(): Promise<SessionUser|null> {
  setResponseHeader('Cache-Control','private, no-store')
  const token = getCookie(COOKIE_NAME)
  if (!token) return null
  const row = await bindings.DB.prepare(`SELECT u.id,u.email,u.full_name,u.role,s.shop_id,sh.status AS shop_status
    FROM sessions se JOIN users u ON u.id=se.user_id LEFT JOIN shop_memberships s ON s.user_id=u.id LEFT JOIN shops sh ON sh.id=s.shop_id
    WHERE se.id_hash=? AND se.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now') AND u.status='active' LIMIT 1`)
    .bind(await digest(token)).first<{id:string;email:string;full_name:string;role:SessionUser['role'];shop_id:string|null;shop_status:string|null}>()
  if (!row) return null
  return {id:row.id,email:row.email,fullName:row.full_name,role:row.role,shopId:row.shop_id,shopStatus:row.shop_status}
}
export async function startSession(userId: string) {
  const token = newToken(), ttl = Number(bindings.SESSION_TTL_SECONDS || 604800)
  const expires = new Date(Date.now()+ttl*1000).toISOString()
  await bindings.DB.prepare('INSERT INTO sessions(id_hash,user_id,expires_at) VALUES(?,?,?)').bind(await digest(token),userId,expires).run()
  setCookie(COOKIE_NAME,token,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:ttl})
}
export async function endSession() {
  const token = getCookie(COOKIE_NAME)
  if (token) await bindings.DB.prepare('DELETE FROM sessions WHERE id_hash=?').bind(await digest(token)).run()
  deleteCookie(COOKIE_NAME,{httpOnly:true,secure:true,sameSite:'lax',path:'/'})
}
