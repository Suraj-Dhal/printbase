import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { bindings } from './cloudflare.server'
import { currentUser } from './security.server'
const PricingRule=z.object({paperSize:z.enum(['A4','A3','A5','Letter']),colorMode:z.enum(['bw','color']),sides:z.enum(['single','double']),pricePerSidePaise:z.number().int().min(0).max(10_000_000)})
export const getShopPricing=createServerFn({method:'GET'}).handler(async()=>{
 const user=await currentUser();if(!user||!user.shopId||user.role!=='shopkeeper'||user.shopStatus!=='active')throw new Error('Not authorized')
 return (await bindings.DB.prepare('SELECT id,paper_size,color_mode,sides,price_per_side_paise,effective_from FROM pricing_rules WHERE shop_id=? ORDER BY paper_size,color_mode,sides').bind(user.shopId).all()).results
})
export const setShopPricing=createServerFn({method:'POST'}).validator(PricingRule).handler(async({data})=>{
 const user=await currentUser();if(!user||!user.shopId||user.role!=='shopkeeper'||user.shopStatus!=='active')throw new Error('Not authorized')
 const existing=await bindings.DB.prepare('SELECT * FROM pricing_rules WHERE shop_id=? AND paper_size=? AND color_mode=? AND sides=?').bind(user.shopId,data.paperSize,data.colorMode,data.sides).first()
 const id=crypto.randomUUID()
 await bindings.DB.batch([
  bindings.DB.prepare(`INSERT INTO pricing_rules(id,shop_id,paper_size,color_mode,sides,price_per_side_paise,created_by_user_id) VALUES(?,?,?,?,?,?,?) ON CONFLICT(shop_id,paper_size,color_mode,sides) DO UPDATE SET price_per_side_paise=excluded.price_per_side_paise,effective_from=strftime('%Y-%m-%dT%H:%M:%fZ','now'),created_by_user_id=excluded.created_by_user_id`).bind(id,user.shopId,data.paperSize,data.colorMode,data.sides,data.pricePerSidePaise,user.id),
  bindings.DB.prepare('INSERT INTO audit_events(id,actor_user_id,shop_id,action,entity_type,entity_id,before_json,after_json) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),user.id,user.shopId,'pricing.rule.updated','pricing_rule',id,JSON.stringify(existing),JSON.stringify(data)),
 ])
 return {success:true}
})
