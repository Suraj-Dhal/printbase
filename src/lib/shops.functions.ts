import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { bindings } from './cloudflare.server'
import { currentUser, hashSecret, newToken, digest } from './security.server'

const CreateShop = z.object({name:z.string().trim().min(2).max(120),slug:z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(70),ownerName:z.string().trim().min(2).max(120),ownerEmail:z.string().email().max(254),phone:z.string().max(30).optional(),city:z.string().max(100).optional(),bwSinglePaise:z.number().int().min(0).max(10_000_000),bwDoublePaise:z.number().int().min(0).max(10_000_000),colorSinglePaise:z.number().int().min(0).max(10_000_000),colorDoublePaise:z.number().int().min(0).max(10_000_000)})
type ManagedShop={id:string;name:string;slug:string;status:string;city:string|null;created_at:string;owner_email:string}
export const listManagedShops = createServerFn({method:'GET'}).handler(async () => {
  const user = await currentUser()
  if (!user || !['super_admin','agent'].includes(user.role)) throw new Error('Not authorized')
  const query = user.role === 'super_admin'
    ? bindings.DB.prepare('SELECT s.id,s.name,s.slug,s.status,s.city,s.created_at,u.email AS owner_email FROM shops s JOIN users u ON u.id=s.owner_user_id ORDER BY s.created_at DESC')
    : bindings.DB.prepare('SELECT s.id,s.name,s.slug,s.status,s.city,s.created_at,u.email AS owner_email FROM shops s JOIN users u ON u.id=s.owner_user_id WHERE s.onboarded_by_user_id=? ORDER BY s.created_at DESC').bind(user.id)
  return (await query.all<ManagedShop>()).results
})
export const onboardShop = createServerFn({method:'POST'}).validator(CreateShop).handler(async ({data}) => {
  const actor = await currentUser()
  if (!actor || !['super_admin','agent'].includes(actor.role)) throw new Error('Not authorized')
  const email=data.ownerEmail.trim().toLowerCase()
  if(await bindings.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first()) throw new Error('An account already exists for this email.')
  const shopId=crypto.randomUUID(), ownerId=crypto.randomUUID(), inviteId=crypto.randomUUID()
  const token=newToken(), tokenHash=await digest(token), unusablePassword=await hashSecret(newToken())
  const expires=new Date(Date.now()+7*86400000).toISOString()
  if(await bindings.DB.prepare('SELECT id FROM shops WHERE slug=?').bind(data.slug).first()) throw new Error('That shop URL is already in use.')
  await bindings.DB.batch([
    bindings.DB.prepare("INSERT INTO users(id,email,password_hash,full_name,role,status) VALUES(?,?,?,?,'shopkeeper','invited')").bind(ownerId,email,unusablePassword,data.ownerName),
    bindings.DB.prepare('INSERT INTO shops(id,slug,name,owner_user_id,onboarded_by_user_id,phone,city) VALUES(?,?,?,?,?,?,?)').bind(shopId,data.slug,data.name,ownerId,actor.id,data.phone||null,data.city||null),
    bindings.DB.prepare('INSERT INTO shop_memberships(shop_id,user_id) VALUES(?,?)').bind(shopId,ownerId),
    bindings.DB.prepare('INSERT INTO shop_settings(shop_id) VALUES(?)').bind(shopId),
    ...[
      ['bw','single',data.bwSinglePaise],['bw','double',data.bwDoublePaise],['color','single',data.colorSinglePaise],['color','double',data.colorDoublePaise],
    ].map(([colorMode,sides,price])=>bindings.DB.prepare('INSERT INTO pricing_rules(id,shop_id,paper_size,color_mode,sides,price_per_side_paise,created_by_user_id) VALUES(?,?,\'A4\',?,?,?,?)').bind(crypto.randomUUID(),shopId,colorMode,sides,price,actor.id)),
    bindings.DB.prepare("INSERT INTO invites(id,email,role,shop_id,invited_by_user_id,token_hash,expires_at) VALUES(?,?,'shopkeeper',?,?,?,?)").bind(inviteId,email,shopId,actor.id,tokenHash,expires),
    bindings.DB.prepare("INSERT INTO audit_events(id,actor_user_id,shop_id,action,entity_type,entity_id,after_json) VALUES(?,?,?,'shop.created','shop',?,?)").bind(crypto.randomUUID(),actor.id,shopId,shopId,JSON.stringify({name:data.name,slug:data.slug,ownerEmail:email})),
  ])
  return {shopId,inviteUrl:`${bindings.APP_URL}/invite/${encodeURIComponent(token)}`,expiresAt:expires}
})
