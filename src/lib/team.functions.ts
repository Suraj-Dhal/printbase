import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { bindings } from './cloudflare.server'
import { currentUser, digest, newToken } from './security.server'
const InviteUser=z.object({email:z.string().email().max(254),fullName:z.string().trim().min(2).max(120),role:z.enum(['agent','shopkeeper']),shopId:z.string().uuid().optional()})
export const inviteTeamUser=createServerFn({method:'POST'}).validator(InviteUser).handler(async({data})=>{
 const actor=await currentUser();if(!actor||actor.role!=='super_admin')throw new Error('Not authorized')
 const email=data.email.trim().toLowerCase()
 if(await bindings.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first())throw new Error('An account already exists for this email.')
 if(data.role==='shopkeeper'&&!data.shopId)throw new Error('Shopkeepers must be invited to a shop.')
 if(data.shopId&&!await bindings.DB.prepare('SELECT id FROM shops WHERE id=?').bind(data.shopId).first())throw new Error('Shop not found.')
 const inviteToken=newToken(), userId=crypto.randomUUID(), inviteId=crypto.randomUUID(), shopId=data.shopId||null
 // A random one-time value prevents an invited account from being used before the recipient sets a password.
 const secretHash=await digest(inviteToken), passwordHash=await digest(crypto.randomUUID())
 const now=new Date(), expires=new Date(now.getTime()+7*86400000).toISOString()
 await bindings.DB.batch([
  bindings.DB.prepare("INSERT INTO users(id,email,password_hash,full_name,role,status) VALUES(?,?,?,?,?,'invited')").bind(userId,email,`invite$${passwordHash}`,data.fullName,data.role),
  ...(shopId?[bindings.DB.prepare('INSERT INTO shop_memberships(shop_id,user_id) VALUES(?,?)').bind(shopId,userId)]:[]),
  bindings.DB.prepare('INSERT INTO invites(id,email,role,shop_id,invited_by_user_id,token_hash,expires_at) VALUES(?,?,?,?,?,?,?)').bind(inviteId,email,data.role,shopId,actor.id,secretHash,expires),
  bindings.DB.prepare("INSERT INTO audit_events(id,actor_user_id,shop_id,action,entity_type,entity_id,after_json) VALUES(?,?,?,'user.invited','user',?,?)").bind(crypto.randomUUID(),actor.id,shopId,userId,JSON.stringify({email,role:data.role})),
 ])
 return {inviteUrl:`${bindings.APP_URL}/invite/${encodeURIComponent(inviteToken)}`,expiresAt:expires}
})
