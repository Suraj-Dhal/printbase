import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { bindings } from './cloudflare.server'
import { currentUser, hashSecret } from './security.server'

export const listPlatformUsers=createServerFn({method:'GET'}).handler(async()=>{
 const actor=await currentUser();if(!actor||actor.role!=='super_admin')throw new Error('Not authorized')
 return (await bindings.DB.prepare(`SELECT id,email,full_name,role,status,created_at FROM users ORDER BY created_at DESC`).all()).results
})
const UserState=z.object({userId:z.string().uuid(),status:z.enum(['active','disabled'])})
export const setUserStatus=createServerFn({method:'POST'}).validator(UserState).handler(async({data})=>{
 const actor=await currentUser();if(!actor||actor.role!=='super_admin')throw new Error('Not authorized')
 if(actor.id===data.userId)throw new Error('You cannot disable your own account.')
 const before=await bindings.DB.prepare('SELECT role,status FROM users WHERE id=?').bind(data.userId).first<{role:string;status:string}>();if(!before)throw new Error('User not found')
 if(before.status==='invited'&&data.status==='active')throw new Error('Users must accept their invite before activation.')
 await bindings.DB.batch([
  bindings.DB.prepare("UPDATE users SET status=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(data.status,data.userId),
  bindings.DB.prepare('INSERT INTO audit_events(id,actor_user_id,action,entity_type,entity_id,before_json,after_json) VALUES(?,?,?,?,?,?,?)').bind(crypto.randomUUID(),actor.id,'user.status.updated','user',data.userId,JSON.stringify(before),JSON.stringify({status:data.status})),
 ])
 return {success:true}
})

const ShopStatus=z.object({shopId:z.string().uuid(),status:z.enum(['active','suspended','closed'])})
const ShopDetails=z.object({shopId:z.string().uuid(),name:z.string().trim().min(2).max(120),phone:z.string().max(30).nullable(),address:z.string().max(240).nullable(),city:z.string().max(100).nullable(),state:z.string().max(100).nullable(),planCode:z.string().trim().min(1).max(40)})
export const updateShopDetails=createServerFn({method:'POST'}).validator(ShopDetails).handler(async({data})=>{
 const actor=await currentUser();if(!actor||actor.role!=='super_admin')throw new Error('Not authorized')
 const before=await bindings.DB.prepare('SELECT name,phone,address,city,state,plan_code FROM shops WHERE id=?').bind(data.shopId).first();if(!before)throw new Error('Shop not found')
 await bindings.DB.batch([
  bindings.DB.prepare("UPDATE shops SET name=?,phone=?,address=?,city=?,state=?,plan_code=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(data.name,data.phone,data.address,data.city,data.state,data.planCode,data.shopId),
  bindings.DB.prepare('INSERT INTO audit_events(id,actor_user_id,shop_id,action,entity_type,entity_id,before_json,after_json) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),actor.id,data.shopId,'shop.details.updated','shop',data.shopId,JSON.stringify(before),JSON.stringify(data)),
 ])
 return {success:true}
})

const AdminShopQuery=z.object({shopId:z.string().uuid()})
const AdminShopPassword=z.object({shopId:z.string().uuid(),newPassword:z.string().min(12).max(128)})
export const setShopkeeperPassword=createServerFn({method:'POST'}).validator(AdminShopPassword).handler(async({data})=>{
 const actor=await currentUser();if(!actor||actor.role!=='super_admin')throw new Error('Not authorized')
 const shop=await bindings.DB.prepare('SELECT owner_user_id FROM shops WHERE id=?').bind(data.shopId).first<{owner_user_id:string}>();if(!shop)throw new Error('Shop not found')
 const owner=await bindings.DB.prepare("SELECT id FROM users WHERE id=? AND role='shopkeeper'").bind(shop.owner_user_id).first<{id:string}>();if(!owner)throw new Error('Shopkeeper account not found')
 const hash=await hashSecret(data.newPassword)
 await bindings.DB.batch([
  bindings.DB.prepare("UPDATE users SET password_hash=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(hash,owner.id),
  bindings.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(owner.id),
  bindings.DB.prepare('INSERT INTO audit_events(id,actor_user_id,shop_id,action,entity_type,entity_id) VALUES(?,?,?,?,?,?)').bind(crypto.randomUUID(),actor.id,data.shopId,'shopkeeper.password.reset','user',owner.id),
 ])
 return {success:true}
})
export const getAdminShopConfiguration=createServerFn({method:'GET'}).validator(AdminShopQuery).handler(async({data})=>{
 const actor=await currentUser();if(!actor||actor.role!=='super_admin')throw new Error('Not authorized')
 const [shop,pricing]=await Promise.all([
  bindings.DB.prepare(`SELECT s.id,s.name,s.phone,s.address,s.city,s.state,s.plan_code,s.status,s.retention_hours,
    ss.default_color_mode,ss.default_sides,ss.default_pages_per_sheet,ss.minimum_charge_paise
    FROM shops s JOIN shop_settings ss ON ss.shop_id=s.id WHERE s.id=?`).bind(data.shopId).first(),
  bindings.DB.prepare('SELECT id,paper_size,color_mode,sides,price_per_side_paise FROM pricing_rules WHERE shop_id=? ORDER BY paper_size,color_mode,sides').bind(data.shopId).all(),
 ])
 if(!shop)throw new Error('Shop not found')
 return {shop,pricing:pricing.results}
})

const PlatformShopSettings=z.object({shopId:z.string().uuid(),retentionHours:z.number().int().min(1).max(8760),defaultColorMode:z.enum(['bw','color']),defaultSides:z.enum(['single','double']),defaultPagesPerSheet:z.union([z.literal(1),z.literal(2),z.literal(4),z.literal(6)]),minimumChargePaise:z.number().int().min(0).max(10_000_000)})
export const updatePlatformShopConfiguration=createServerFn({method:'POST'}).validator(PlatformShopSettings).handler(async({data})=>{
 const actor=await currentUser();if(!actor||actor.role!=='super_admin')throw new Error('Not authorized')
 const before=await bindings.DB.prepare(`SELECT s.retention_hours,ss.default_color_mode,ss.default_sides,ss.default_pages_per_sheet,ss.minimum_charge_paise
   FROM shops s JOIN shop_settings ss ON ss.shop_id=s.id WHERE s.id=?`).bind(data.shopId).first()
 if(!before)throw new Error('Shop not found')
 await bindings.DB.batch([
  bindings.DB.prepare("UPDATE shops SET retention_hours=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(data.retentionHours,data.shopId),
  bindings.DB.prepare("UPDATE shop_settings SET default_color_mode=?,default_sides=?,default_pages_per_sheet=?,minimum_charge_paise=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE shop_id=?").bind(data.defaultColorMode,data.defaultSides,data.defaultPagesPerSheet,data.minimumChargePaise,data.shopId),
  bindings.DB.prepare('INSERT INTO audit_events(id,actor_user_id,shop_id,action,entity_type,entity_id,before_json,after_json) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),actor.id,data.shopId,'shop.configuration.updated','shop_settings',data.shopId,JSON.stringify(before),JSON.stringify(data)),
 ])
 return {success:true}
})
const PlatformPricing=z.object({shopId:z.string().uuid(),paperSize:z.enum(['A4','A3','A5','Letter']),colorMode:z.enum(['bw','color']),sides:z.enum(['single','double']),pricePerSidePaise:z.number().int().min(0).max(10_000_000)})
export const setPlatformShopPricing=createServerFn({method:'POST'}).validator(PlatformPricing).handler(async({data})=>{
 const actor=await currentUser();if(!actor||actor.role!=='super_admin')throw new Error('Not authorized')
 const existing=await bindings.DB.prepare('SELECT * FROM pricing_rules WHERE shop_id=? AND paper_size=? AND color_mode=? AND sides=?').bind(data.shopId,data.paperSize,data.colorMode,data.sides).first()
 const id=crypto.randomUUID()
 await bindings.DB.batch([
  bindings.DB.prepare(`INSERT INTO pricing_rules(id,shop_id,paper_size,color_mode,sides,price_per_side_paise,created_by_user_id) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(shop_id,paper_size,color_mode,sides) DO UPDATE SET price_per_side_paise=excluded.price_per_side_paise,effective_from=strftime('%Y-%m-%dT%H:%M:%fZ','now'),created_by_user_id=excluded.created_by_user_id`).bind(id,data.shopId,data.paperSize,data.colorMode,data.sides,data.pricePerSidePaise,actor.id),
  bindings.DB.prepare('INSERT INTO audit_events(id,actor_user_id,shop_id,action,entity_type,entity_id,before_json,after_json) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),actor.id,data.shopId,'pricing.rule.updated','pricing_rule',existing?.id||id,JSON.stringify(existing),JSON.stringify(data)),
 ])
 return {success:true}
})
export const setShopStatus=createServerFn({method:'POST'}).validator(ShopStatus).handler(async ({data})=>{
 const actor=await currentUser(); if(!actor||actor.role!=='super_admin') throw new Error('Not authorized')
 const before=await bindings.DB.prepare('SELECT status FROM shops WHERE id=?').bind(data.shopId).first<{status:string}>(); if(!before) throw new Error('Shop not found')
 await bindings.DB.batch([
  bindings.DB.prepare("UPDATE shops SET status=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(data.status,data.shopId),
  bindings.DB.prepare('INSERT INTO audit_events(id,actor_user_id,shop_id,action,entity_type,entity_id,before_json,after_json) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),actor.id,data.shopId,`shop.${data.status}`,'shop',data.shopId,JSON.stringify(before),JSON.stringify({status:data.status})),
 ])
 return {success:true}
})

const DeleteShop=z.object({shopId:z.string().uuid()})
export const deleteShop=createServerFn({method:'POST'}).validator(DeleteShop).handler(async ({data})=>{
 const actor=await currentUser(); if(!actor||actor.role!=='super_admin') throw new Error('Not authorized')
 const shop=await bindings.DB.prepare('SELECT id,name,slug,owner_user_id FROM shops WHERE id=?').bind(data.shopId).first<{id:string;name:string;slug:string;owner_user_id:string}>()
 if(!shop) throw new Error('Shop not found')
 const objectKeys:string[]=[]
 let cursor:string|undefined
 do {
  const page=await bindings.FILES.list({prefix:`shops/${shop.id}/`,limit:1000,cursor})
  objectKeys.push(...page.objects.map(object=>object.key))
  cursor=page.truncated?page.cursor:undefined
 } while(cursor)
 await bindings.DB.batch([
  bindings.DB.prepare('UPDATE audit_events SET shop_id=NULL WHERE shop_id=?').bind(shop.id),
  bindings.DB.prepare('DELETE FROM payments WHERE shop_id=?').bind(shop.id),
  bindings.DB.prepare('DELETE FROM price_adjustments WHERE shop_id=?').bind(shop.id),
  bindings.DB.prepare('DELETE FROM order_items WHERE shop_id=?').bind(shop.id),
  bindings.DB.prepare('DELETE FROM uploads WHERE shop_id=?').bind(shop.id),
  bindings.DB.prepare('DELETE FROM orders WHERE shop_id=?').bind(shop.id),
  bindings.DB.prepare('DELETE FROM pricing_rules WHERE shop_id=?').bind(shop.id),
  bindings.DB.prepare('DELETE FROM shop_settings WHERE shop_id=?').bind(shop.id),
  bindings.DB.prepare('DELETE FROM invites WHERE shop_id=?').bind(shop.id),
  bindings.DB.prepare('DELETE FROM shop_memberships WHERE shop_id=?').bind(shop.id),
  bindings.DB.prepare('DELETE FROM shops WHERE id=?').bind(shop.id),
  bindings.DB.prepare("UPDATE users SET status='disabled',updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND NOT EXISTS(SELECT 1 FROM shop_memberships WHERE user_id=?)").bind(shop.owner_user_id,shop.owner_user_id),
  bindings.DB.prepare("INSERT INTO audit_events(id,actor_user_id,action,entity_type,entity_id,before_json) VALUES(?,?,'shop.deleted','shop',?,?)").bind(crypto.randomUUID(),actor.id,shop.id,JSON.stringify({name:shop.name,slug:shop.slug})),
 ])
 await Promise.all(objectKeys.map(key=>bindings.FILES.delete(key)))
 return {success:true}
})

const ShopSettings=z.object({shopId:z.string().uuid(),retentionHours:z.number().int().min(1).max(8760),defaultColorMode:z.enum(['bw','color']),defaultSides:z.enum(['single','double']),defaultPagesPerSheet:z.union([z.literal(1),z.literal(2),z.literal(4),z.literal(6)]),minimumChargePaise:z.number().int().min(0).max(10_000_000)})
export const getShopConfiguration=createServerFn({method:'GET'}).handler(async()=>{
 const actor=await currentUser();if(!actor||!actor.shopId||actor.role!=='shopkeeper'||actor.shopStatus!=='active')throw new Error('Not authorized')
 return bindings.DB.prepare(`SELECT s.id,s.retention_hours,ss.default_color_mode,ss.default_sides,ss.default_pages_per_sheet,ss.minimum_charge_paise
   FROM shops s JOIN shop_settings ss ON ss.shop_id=s.id WHERE s.id=? AND s.status='active'`).bind(actor.shopId).first()
})
export const updateShopConfiguration=createServerFn({method:'POST'}).validator(ShopSettings).handler(async ({data})=>{
 const actor=await currentUser(); if(!actor) throw new Error('Not authorized')
 const allowed=actor.role==='super_admin' || (actor.role==='shopkeeper' && actor.shopId===data.shopId)
 if(!allowed) throw new Error('Not authorized')
 const shop=await bindings.DB.prepare('SELECT status FROM shops WHERE id=?').bind(data.shopId).first<{status:string}>(); if(!shop || (shop.status!=='active'&&actor.role!=='super_admin')) throw new Error('Shop is not active')
 const before=await bindings.DB.prepare('SELECT * FROM shop_settings WHERE shop_id=?').bind(data.shopId).first()
 await bindings.DB.batch([
  bindings.DB.prepare(`UPDATE shops SET retention_hours=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`).bind(data.retentionHours,data.shopId),
  bindings.DB.prepare(`UPDATE shop_settings SET default_color_mode=?,default_sides=?,default_pages_per_sheet=?,minimum_charge_paise=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE shop_id=?`).bind(data.defaultColorMode,data.defaultSides,data.defaultPagesPerSheet,data.minimumChargePaise,data.shopId),
  bindings.DB.prepare('INSERT INTO audit_events(id,actor_user_id,shop_id,action,entity_type,entity_id,before_json,after_json) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),actor.id,data.shopId,'shop.configuration.updated','shop_settings',data.shopId,JSON.stringify(before),JSON.stringify(data)),
 ])
 return {success:true}
})
