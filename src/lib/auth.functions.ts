import { createServerFn } from '@tanstack/react-start'
import { setResponseHeader } from '@tanstack/react-start/server'
import { z } from 'zod'
import { bindings } from './cloudflare.server'
import { consumeAttempt, currentUser, endSession, hashSecret, startSession, verifySecret } from './security.server'

const Credentials = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(128) })
export const signIn = createServerFn({ method: 'POST' }).validator(Credentials).handler(async ({data}) => {
  setResponseHeader('Cache-Control','no-store')
  const email = data.email.trim().toLowerCase()
  await consumeAttempt('login-ip',20)
  await consumeAttempt(`login-email:${email}`,6)
  const row = await bindings.DB.prepare("SELECT id,password_hash,status FROM users WHERE email=? AND role IN ('super_admin','agent','shopkeeper')").bind(email).first<{id:string;password_hash:string;status:string}>()
  if (!row || row.status !== 'active' || !(await verifySecret(data.password,row.password_hash))) throw new Error('Email or password is incorrect.')
  await startSession(row.id)
  return { success: true }
})
export const signOut = createServerFn({ method: 'POST' }).handler(async () => { await endSession(); return {success:true} })
export const getCurrentUser = createServerFn({ method: 'GET' }).handler(async () => currentUser())

const ChangePassword = z.object({currentPassword:z.string().min(1).max(128),newPassword:z.string().min(12).max(128)})
export const changeOwnPassword = createServerFn({method:'POST'}).validator(ChangePassword).handler(async({data})=>{
  const actor=await currentUser()
  if(!actor||actor.role!=='shopkeeper'||actor.shopStatus!=='active')throw new Error('Not authorized')
  const row=await bindings.DB.prepare('SELECT password_hash FROM users WHERE id=? AND status=\'active\'').bind(actor.id).first<{password_hash:string}>()
  if(!row||!(await verifySecret(data.currentPassword,row.password_hash)))throw new Error('Current password is incorrect.')
  const hash=await hashSecret(data.newPassword)
  await bindings.DB.batch([
    bindings.DB.prepare("UPDATE users SET password_hash=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(hash,actor.id),
    bindings.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(actor.id),
  ])
  await startSession(actor.id)
  return {success:true}
})
