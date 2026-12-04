import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { bindings } from './cloudflare.server'
import { currentUser, digest, hashSecret } from './security.server'

const AcceptInvite=z.object({token:z.string().min(30).max(100),fullName:z.string().trim().min(2).max(120),password:z.string().min(12).max(128)})
export const acceptInvite=createServerFn({method:'POST'}).validator(AcceptInvite).handler(async ({data})=>{
 if(await currentUser()) throw new Error('Sign out before accepting an invite.')
 const tokenHash=await digest(data.token)
 const invite=await bindings.DB.prepare(`SELECT i.id,i.email,i.role,i.shop_id FROM invites i WHERE i.token_hash=? AND i.accepted_at IS NULL AND i.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')`).bind(tokenHash).first<{id:string;email:string;role:string;shop_id:string|null}>()
 if(!invite) throw new Error('Invite is invalid or has expired.')
 const invitedUser=await bindings.DB.prepare("SELECT id FROM users WHERE email=? AND role=? AND status='invited'").bind(invite.email,invite.role).first<{id:string}>()
 if(!invitedUser)throw new Error('This invite is no longer available.')
 const passwordHash=await hashSecret(data.password)
 await bindings.DB.batch([
  bindings.DB.prepare("UPDATE users SET password_hash=?,full_name=?,status='active',updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE email=? AND role=? AND status='invited'").bind(passwordHash,data.fullName,invite.email,invite.role),
  bindings.DB.prepare("UPDATE invites SET accepted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND accepted_at IS NULL").bind(invite.id),
  bindings.DB.prepare('INSERT INTO audit_events(id,shop_id,action,entity_type,entity_id,after_json) VALUES(?,?,?,?,?,?)').bind(crypto.randomUUID(),invite.shop_id,'invite.accepted','invite',invite.id,JSON.stringify({email:invite.email,role:invite.role})),
 ])
 const user=await bindings.DB.prepare("SELECT id FROM users WHERE email=? AND status='active'").bind(invite.email).first<{id:string}>()
 if(!user) throw new Error('Invite account could not be activated.')
 return {success:true}
})
