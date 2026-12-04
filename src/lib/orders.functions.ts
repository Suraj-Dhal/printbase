import { createServerFn } from '@tanstack/react-start'
import { getRequestHeader } from '@tanstack/react-start/server'
import { z } from 'zod'
import { bindings } from './cloudflare.server'
import { currentUser, digest } from './security.server'
import { getActivePages, normalizePrintConfig } from './print-config'

const PageOverrideSchema=z.object({skip:z.boolean().optional(),colorMode:z.enum(['bw','color']).optional(),orientation:z.enum(['portrait','landscape']).optional(),rotation:z.union([z.literal(0),z.literal(90),z.literal(180),z.literal(270)]).optional(),scalePercent:z.number().int().min(50).max(150).optional()})
const PrintConfigSchema=z.object({pageRange:z.string().max(120).optional(),marginMode:z.enum(['default','narrow','none','wide']).optional(),scaleMode:z.enum(['fit','actual','custom']).optional(),scalePercent:z.number().int().min(50).max(150).optional(),brightness:z.number().int().min(70).max(130).optional(),contrast:z.number().int().min(70).max(150).optional(),sheetBorder:z.boolean().optional(),notes:z.string().trim().max(160).optional(),pageOverrides:z.record(z.string().regex(/^[1-9]\d{0,3}$/),PageOverrideSchema).optional()})

const Slug=z.object({slug:z.string().min(1).max(70)})
const Choice=z.object({uploadId:z.string().uuid(),copies:z.number().int().min(1).max(100),paperSize:z.enum(['A4','A3','A5','Letter']),orientation:z.enum(['portrait','landscape']),colorMode:z.enum(['bw','color']),sides:z.enum(['single','double']),pagesPerSheet:z.union([z.literal(1),z.literal(2),z.literal(4),z.literal(6)]),pageRange:z.string().max(120).optional(),printConfig:PrintConfigSchema.optional()})
const Estimate=z.object({slug:z.string().min(1).max(70),guestToken:z.string().min(32).max(100),items:z.array(Choice).min(1).max(20)})
const Submit=Estimate.extend({idempotencyKey:z.string().uuid(),customerName:z.string().trim().max(120).optional(),customerPhone:z.string().trim().max(30).optional()})

let printConfigReady: Promise<void> | null = null
async function ensurePrintConfigColumn() {
 if (!printConfigReady) {
  printConfigReady = (async () => {
   try {
    const info = await bindings.DB.prepare('PRAGMA table_info(order_items)').all<{name:string}>()
    if (!info.results.some(col => col.name === 'print_config_json')) {
     await bindings.DB.prepare('ALTER TABLE order_items ADD COLUMN print_config_json TEXT').run()
    }
   } catch (err) {
    const msg = err instanceof Error ? err.message : ''
    if (!msg.toLowerCase().includes('duplicate column')) {
     printConfigReady = null
     throw err
    }
   }
  })()
 }
 return printConfigReady
}

async function shopBySlug(slug:string){
 return bindings.DB.prepare(`SELECT s.id,s.name,s.slug,s.status,s.retention_hours,ss.default_paper_size,ss.default_orientation,ss.default_color_mode,ss.default_sides,ss.default_pages_per_sheet,ss.minimum_charge_paise
 FROM shops s JOIN shop_settings ss ON ss.shop_id=s.id WHERE s.slug=? AND s.status='active'`).bind(slug).first<{id:string;name:string;slug:string;status:string;retention_hours:number;default_paper_size:string;default_orientation:string;default_color_mode:string;default_sides:string;default_pages_per_sheet:number;minimum_charge_paise:number}>()
}
async function takePublicRate(scope:string,limit:number){
 const ip=getRequestHeader('cf-connecting-ip')||'unknown'
 const key=await digest(`${scope}:${ip}`),minute=Math.floor(Date.now()/60000)
 const result=await bindings.DB.prepare(`INSERT INTO public_rate_limits(scope_hash,window_minute,request_count) VALUES(?,?,1)
 ON CONFLICT(scope_hash) DO UPDATE SET request_count=CASE WHEN window_minute=excluded.window_minute THEN request_count+1 ELSE 1 END,window_minute=excluded.window_minute RETURNING request_count`).bind(key,minute).first<{request_count:number}>()
 if(!result||result.request_count>limit)throw new Error('Too many requests. Please wait a moment and try again.')
}
async function priceItems(shopId:string,guestToken:string,items:z.infer<typeof Choice>[]){
 const tokenHash=await digest(guestToken)
 const {results:rules}=await bindings.DB.prepare('SELECT paper_size,color_mode,sides,price_per_side_paise FROM pricing_rules WHERE shop_id=?').bind(shopId).all<{paper_size:string;color_mode:string;sides:string;price_per_side_paise:number}>()
 const prices=new Map(rules.map(rule=>[`${rule.paper_size}:${rule.color_mode}:${rule.sides}`,rule.price_per_side_paise]))
 const priced=[]
 for(const item of items){
  const upload=await bindings.DB.prepare(`SELECT id,page_count,file_size_bytes FROM uploads WHERE id=? AND shop_id=? AND uploaded_by_token_hash=? AND attached_order_id IS NULL AND deleted_at IS NULL AND expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')`).bind(item.uploadId,shopId,tokenHash).first<{id:string;page_count:number|null;file_size_bytes:number}>()
  if(!upload)throw new Error('One of these uploaded files is no longer available. Please upload it again.')
  const totalPages=Math.max(1,upload.page_count||1)
  const config=normalizePrintConfig(item.printConfig,item.pageRange)
  const activePages=getActivePages(totalPages,config)
  if(activePages.length===0)throw new Error('Select at least one page to print for each file.')
  let bwPages=0,colorPages=0
  for(const pageNum of activePages){
   const effectiveColor=config.pageOverrides[String(pageNum)]?.colorMode??item.colorMode
   if(effectiveColor==='color')colorPages++
   else bwPages++
  }
  const billUnits=(count:number)=>{const physicalSides=Math.ceil(count/item.pagesPerSheet);return item.sides==='double'?Math.ceil(physicalSides/2):physicalSides}
  let perCopyPaise=0
  if(bwPages>0){
   const bwRule=prices.get(`${item.paperSize}:bw:${item.sides}`)
   if(bwRule===undefined)throw new Error(`This shop has not configured ${item.paperSize} black and white pricing for ${item.sides}-sided printing.`)
   perCopyPaise+=billUnits(bwPages)*bwRule
  }
  if(colorPages>0){
   const colorRule=prices.get(`${item.paperSize}:color:${item.sides}`)
   if(colorRule===undefined)throw new Error(`This shop has not configured ${item.paperSize} color pricing for ${item.sides}-sided printing.`)
   perCopyPaise+=billUnits(colorPages)*colorRule
  }
  const estimatePaise=perCopyPaise*item.copies
  if(!Number.isSafeInteger(estimatePaise)||estimatePaise>100_000_000)throw new Error('This order is above the maximum online estimate. Ask the shopkeeper for help.')
  priced.push({...item,config,pageCount:activePages.length,fileSizeBytes:upload.file_size_bytes,estimatePaise})
 }
 return priced
}

export const getPublicShop=createServerFn({method:'GET'}).validator(Slug).handler(async({data})=>{
 const shop=await shopBySlug(data.slug);if(!shop)throw new Error('This shop is unavailable.')
 const prices=await bindings.DB.prepare('SELECT paper_size,color_mode,sides,price_per_side_paise FROM pricing_rules WHERE shop_id=? ORDER BY paper_size,color_mode,sides').bind(shop.id).all()
 return {shop:{name:shop.name,slug:shop.slug,defaultPaperSize:shop.default_paper_size,defaultOrientation:shop.default_orientation,defaultColorMode:shop.default_color_mode,defaultSides:shop.default_sides,defaultPagesPerSheet:shop.default_pages_per_sheet},prices:prices.results}
})

const UploadFields=z.object({slug:z.string().min(1).max(70),guestToken:z.string().min(32).max(100),file:z.instanceof(File)})
export const uploadCustomerFile=createServerFn({method:'POST'}).validator((form:FormData)=>{
 if(!(form instanceof FormData))throw new Error('Upload form is missing.')
 return UploadFields.parse({slug:form.get('slug'),guestToken:form.get('guestToken'),file:form.get('file')})
}).handler(async({data})=>{
 const shop=await shopBySlug(data.slug);if(!shop)throw new Error('This shop is unavailable.')
 await takePublicRate(`upload:${shop.id}`,12)
 const file=data.file
 if(file.size<1||file.size>25*1024*1024)throw new Error('Each file must be smaller than 25 MB.')
 const tokenHash=await digest(data.guestToken)
 const current=await bindings.DB.prepare(`SELECT COUNT(*) AS files,COALESCE(SUM(file_size_bytes),0) AS bytes FROM uploads WHERE shop_id=? AND uploaded_by_token_hash=? AND attached_order_id IS NULL AND deleted_at IS NULL AND expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')`).bind(shop.id,tokenHash).first<{files:number;bytes:number}>()
 if((current?.files||0)>=20)throw new Error('An order can include up to 20 files.')
 if((current?.bytes||0)+file.size>100*1024*1024)throw new Error('The files in an order can total up to 100 MB.')
 const bytes=new Uint8Array(await file.arrayBuffer())
 const pdf=bytes.length>=5&&new TextDecoder().decode(bytes.subarray(0,5))==='%PDF-'
 const png=bytes.length>=8&&bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71
 const jpg=bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255
 const mime=pdf?'application/pdf':png?'image/png':jpg?'image/jpeg':null
 if(!mime)throw new Error('Upload a valid PDF, PNG, or JPEG file.')
 const pageCount=mime==='application/pdf'?Math.max(1,(new TextDecoder('latin1').decode(bytes).match(/\/Type\s*\/Page\b/g)||[]).length):1
 if(pageCount>10000)throw new Error('This PDF has too many pages for online ordering.')
 const id=crypto.randomUUID(), objectKey=`shops/${shop.id}/${crypto.randomUUID()}/${id}`
 const name=file.name.replace(/[\\/\u0000-\u001f]/g,'_').slice(0,200)||'document'
 const expiresAt=new Date(Date.now()+shop.retention_hours*3600000).toISOString()
 await bindings.FILES.put(objectKey,bytes,{httpMetadata:{contentType:mime},customMetadata:{shopId:shop.id,uploadId:id}})
 try {
  await bindings.DB.prepare(`INSERT INTO uploads(id,shop_id,uploaded_by_token_hash,object_key,original_filename,mime_type,file_size_bytes,page_count,expires_at) VALUES(?,?,?,?,?,?,?,?,?)`)
   .bind(id,shop.id,tokenHash,objectKey,name,mime,file.size,pageCount,expiresAt).run()
 } catch(error){await bindings.FILES.delete(objectKey);throw error}
 return {id,name,mimeType:mime,size:file.size,pageCount}
})

export const estimateOrder=createServerFn({method:'POST'}).validator(Estimate).handler(async({data})=>{
 const shop=await shopBySlug(data.slug);if(!shop)throw new Error('This shop is unavailable.')
 await takePublicRate(`estimate:${shop.id}`,30)
 const priced=await priceItems(shop.id,data.guestToken,data.items)
 const subtotal=priced.reduce((sum,item)=>sum+item.estimatePaise,0)
 return {items:priced.map(({uploadId,estimatePaise,pageCount})=>({uploadId,estimatePaise,pageCount})),totalPaise:Math.max(subtotal,shop.minimum_charge_paise)}
})

export const submitCustomerOrder=createServerFn({method:'POST'}).validator(Submit).handler(async({data})=>{
 const shop=await shopBySlug(data.slug);if(!shop)throw new Error('This shop is unavailable.')
 await takePublicRate(`order:${shop.id}`,5)
 const existing=await bindings.DB.prepare('SELECT order_number FROM orders WHERE shop_id=? AND idempotency_key=?').bind(shop.id,data.idempotencyKey).first<{order_number:string}>()
 if(existing)return {orderNumber:existing.order_number}
 await ensurePrintConfigColumn()
 const priced=await priceItems(shop.id,data.guestToken,data.items)
 if(priced.reduce((sum,item)=>sum+item.fileSizeBytes,0)>100*1024*1024)throw new Error('The files in this order exceed 100 MB.')
 const subtotal=priced.reduce((sum,item)=>sum+item.estimatePaise,0),estimated=Math.max(subtotal,shop.minimum_charge_paise)
 const orderId=crypto.randomUUID(),orderNumber=`PB-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().slice(0,4).toUpperCase()}`
 const tokenHash=await digest(data.guestToken)
 const statements=[bindings.DB.prepare(`INSERT INTO orders(id,shop_id,order_number,idempotency_key,customer_name,customer_phone,estimated_total_paise) VALUES(?,?,?,?,?,?,?)`).bind(orderId,shop.id,orderNumber,data.idempotencyKey,data.customerName||null,data.customerPhone||null,estimated)]
 for(const item of priced){
  statements.push(bindings.DB.prepare(`INSERT INTO order_items(id,shop_id,order_id,upload_id,copies,paper_size,orientation,color_mode,sides,pages_per_sheet,page_range,print_config_json,estimate_paise) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),shop.id,orderId,item.uploadId,item.copies,item.paperSize,item.orientation,item.colorMode,item.sides,item.pagesPerSheet,item.config.pageRange||null,JSON.stringify(item.config),item.estimatePaise))
  statements.push(bindings.DB.prepare('UPDATE uploads SET attached_order_id=? WHERE id=? AND shop_id=? AND uploaded_by_token_hash=? AND attached_order_id IS NULL').bind(orderId,item.uploadId,shop.id,tokenHash))
 }
 statements.push(bindings.DB.prepare(`INSERT INTO audit_events(id,shop_id,action,entity_type,entity_id,after_json) VALUES(?,?,'order.submitted','order',?,?)`).bind(crypto.randomUUID(),shop.id,orderId,JSON.stringify({orderNumber,estimatedTotalPaise:estimated})))
 try { await bindings.DB.batch(statements) }
 catch(error){const duplicate=await bindings.DB.prepare('SELECT order_number FROM orders WHERE shop_id=? AND idempotency_key=?').bind(shop.id,data.idempotencyKey).first<{order_number:string}>();if(duplicate)return {orderNumber:duplicate.order_number};throw error}
 const room=bindings.SHOP_LIVE.idFromName(shop.id)
 await bindings.SHOP_LIVE.get(room).fetch('https://shop-live/new-order',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'queue_changed'})})
 return {orderNumber}
})

export type QueueOrder={id:string;order_number:string;customer_name:string|null;status:string;estimated_total_paise:number;created_at:string;file_count:number}
const OrderId=z.object({orderId:z.string().uuid()})
export const getShopOrderItems=createServerFn({method:'GET'}).validator(OrderId).handler(async({data})=>{
 const user=await currentUser();if(!user||user.role!=='shopkeeper'||!user.shopId||user.shopStatus!=='active')throw new Error('Not authorized')
 await ensurePrintConfigColumn()
 const order=await bindings.DB.prepare('SELECT id FROM orders WHERE id=? AND shop_id=?').bind(data.orderId,user.shopId).first()
 if(!order)throw new Error('Order not found.')
 return (await bindings.DB.prepare(`SELECT oi.id,oi.upload_id,oi.copies,oi.paper_size,oi.orientation,oi.color_mode,oi.sides,oi.pages_per_sheet,oi.page_range,oi.print_config_json,oi.estimate_paise,oi.settings_changed,
   u.original_filename,u.mime_type,u.page_count,u.file_size_bytes,u.deleted_at
   FROM order_items oi JOIN uploads u ON u.id=oi.upload_id AND u.shop_id=oi.shop_id
   WHERE oi.order_id=? AND oi.shop_id=? ORDER BY u.created_at`).bind(data.orderId,user.shopId).all()).results
})

const ItemSettings=z.object({orderId:z.string().uuid(),uploadId:z.string().uuid(),copies:z.number().int().min(1).max(500),paperSize:z.enum(['A4','A3','A5','Letter']),orientation:z.enum(['portrait','landscape']),colorMode:z.enum(['bw','color']),sides:z.enum(['single','double']),pagesPerSheet:z.union([z.literal(1),z.literal(2),z.literal(4),z.literal(6)]),pageRange:z.string().max(120).nullable().optional(),printConfig:PrintConfigSchema.optional()})
export const updateOrderItemSettings=createServerFn({method:'POST'}).validator(ItemSettings).handler(async({data})=>{
 const user=await currentUser();if(!user||user.role!=='shopkeeper'||!user.shopId||user.shopStatus!=='active')throw new Error('Not authorized')
 await ensurePrintConfigColumn()
 const order=await bindings.DB.prepare('SELECT status FROM orders WHERE id=? AND shop_id=?').bind(data.orderId,user.shopId).first<{status:string}>()
 if(!order||['completed','cancelled'].includes(order.status))throw new Error('This order can no longer be edited.')
 const before=await bindings.DB.prepare(`SELECT oi.copies,oi.paper_size,oi.orientation,oi.color_mode,oi.sides,oi.pages_per_sheet,oi.page_range,oi.print_config_json,oi.estimate_paise,u.original_filename
   FROM order_items oi JOIN uploads u ON u.id=oi.upload_id AND u.shop_id=oi.shop_id WHERE oi.order_id=? AND oi.upload_id=? AND oi.shop_id=?`).bind(data.orderId,data.uploadId,user.shopId).first<Record<string,unknown>>()
 if(!before)throw new Error('File not found in this order.')
 const normalized=normalizePrintConfig(data.printConfig,data.pageRange)
 const nextRange=normalized.pageRange||null
 const nextConfigJson=JSON.stringify(normalized)
 await bindings.DB.batch([
   bindings.DB.prepare('UPDATE order_items SET copies=?,paper_size=?,orientation=?,color_mode=?,sides=?,pages_per_sheet=?,page_range=?,print_config_json=?,settings_changed=1 WHERE order_id=? AND upload_id=? AND shop_id=?').bind(data.copies,data.paperSize,data.orientation,data.colorMode,data.sides,data.pagesPerSheet,nextRange,nextConfigJson,data.orderId,data.uploadId,user.shopId),
   bindings.DB.prepare(`INSERT INTO audit_events(id,actor_user_id,shop_id,action,entity_type,entity_id,before_json,after_json) VALUES(?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),user.id,user.shopId,'order.item.settings.updated','order_item',data.uploadId,JSON.stringify(before),JSON.stringify({copies:data.copies,paperSize:data.paperSize,orientation:data.orientation,colorMode:data.colorMode,sides:data.sides,pagesPerSheet:data.pagesPerSheet,pageRange:nextRange,printConfig:normalized,originalEstimatePaise:before.estimate_paise})),
 ])
 return {success:true}
})

export const getShopOrderQueue=createServerFn({method:'GET'}).handler(async()=>{
 const user=await currentUser();if(!user||user.role!=='shopkeeper'||!user.shopId||user.shopStatus!=='active')throw new Error('Not authorized')
 return (await bindings.DB.prepare(`SELECT o.id,o.order_number,o.customer_name,o.status,o.estimated_total_paise,o.created_at,
  (SELECT COUNT(*) FROM order_items i WHERE i.shop_id=o.shop_id AND i.order_id=o.id) AS file_count
  FROM orders o WHERE o.shop_id=? AND o.status NOT IN ('completed','cancelled') ORDER BY o.created_at ASC LIMIT 100`).bind(user.shopId).all<QueueOrder>()).results
})

const OrderStatus=z.object({orderId:z.string().uuid(),status:z.enum(['reviewing','confirmed','printing','printed','completed','cancelled'])})
const AllowedTransitions:Record<string,string[]>={submitted:['reviewing','cancelled'],reviewing:['confirmed','cancelled'],confirmed:['printing','cancelled'],printing:['printed','cancelled'],printed:['completed'],completed:[],cancelled:[]}
export const updateOrderStatus=createServerFn({method:'POST'}).validator(OrderStatus).handler(async({data})=>{
 const user=await currentUser();if(!user||user.role!=='shopkeeper'||!user.shopId||user.shopStatus!=='active')throw new Error('Not authorized')
 const order=await bindings.DB.prepare('SELECT status,order_number FROM orders WHERE id=? AND shop_id=?').bind(data.orderId,user.shopId).first<{status:string;order_number:string}>()
 if(!order)throw new Error('Order not found.')
 if(!AllowedTransitions[order.status]?.includes(data.status))throw new Error(`Order cannot move from ${order.status} to ${data.status}.`)
 const statements=[
  bindings.DB.prepare('UPDATE orders SET status=?,updated_at=strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\') WHERE id=? AND shop_id=? AND status=?').bind(data.status,data.orderId,user.shopId,order.status),
  bindings.DB.prepare('INSERT INTO audit_events(id,actor_user_id,shop_id,action,entity_type,entity_id,before_json,after_json) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),user.id,user.shopId,`order.${data.status}`,'order',data.orderId,JSON.stringify({status:order.status}),JSON.stringify({status:data.status})),
 ]
 if(data.status==='completed'||data.status==='cancelled')statements.push(bindings.DB.prepare(`UPDATE uploads SET expires_at=strftime('%Y-%m-%dT%H:%M:%fZ',datetime('now',(SELECT '+'||shops.retention_hours||' hours' FROM shops WHERE shops.id=uploads.shop_id))) WHERE attached_order_id=? AND shop_id=? AND deleted_at IS NULL`).bind(data.orderId,user.shopId))
 await bindings.DB.batch(statements)
 return {success:true,orderNumber:order.order_number}
})

const FinalPrice=z.object({orderId:z.string().uuid(),finalTotalPaise:z.number().int().min(0).max(100_000_000),discountPaise:z.number().int().min(0).max(100_000_000),reason:z.string().max(240).optional()})
export const setOrderFinalPrice=createServerFn({method:'POST'}).validator(FinalPrice).handler(async({data})=>{
 const user=await currentUser();if(!user||user.role!=='shopkeeper'||!user.shopId||user.shopStatus!=='active')throw new Error('Not authorized')
 const order=await bindings.DB.prepare('SELECT estimated_total_paise,amount_paid_paise,status FROM orders WHERE id=? AND shop_id=?').bind(data.orderId,user.shopId).first<{estimated_total_paise:number;amount_paid_paise:number;status:string}>()
 if(!order||['completed','cancelled'].includes(order.status))throw new Error('Order is not editable.')
 if(data.finalTotalPaise<order.amount_paid_paise)throw new Error('Final amount cannot be lower than payments already recorded.')
 const before=await bindings.DB.prepare('SELECT final_total_paise,discount_total_paise FROM orders WHERE id=? AND shop_id=?').bind(data.orderId,user.shopId).first()
 await bindings.DB.batch([
  bindings.DB.prepare(`UPDATE orders SET final_total_paise=?,discount_total_paise=?,payment_status=CASE WHEN amount_paid_paise>=? THEN 'paid' WHEN amount_paid_paise>0 THEN 'partial' ELSE 'unpaid' END,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND shop_id=?`).bind(data.finalTotalPaise,data.discountPaise,data.finalTotalPaise,data.orderId,user.shopId),
  bindings.DB.prepare('INSERT INTO price_adjustments(id,shop_id,order_id,original_estimate_paise,adjustment_paise,discount_paise,final_amount_paise,reason,adjusted_by_user_id) VALUES(?,?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),user.shopId,data.orderId,order.estimated_total_paise,data.finalTotalPaise-order.estimated_total_paise,data.discountPaise,data.finalTotalPaise,data.reason||null,user.id),
  bindings.DB.prepare('INSERT INTO audit_events(id,actor_user_id,shop_id,action,entity_type,entity_id,before_json,after_json) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),user.id,user.shopId,'order.price.updated','order',data.orderId,JSON.stringify(before),JSON.stringify({finalTotalPaise:data.finalTotalPaise,discountPaise:data.discountPaise,reason:data.reason||null})),
 ])
 return {success:true}
})

const Payment=z.object({orderId:z.string().uuid(),idempotencyKey:z.string().uuid(),amountPaise:z.number().int().positive().max(100_000_000),method:z.enum(['cash','upi','other'])})
export const recordOrderPayment=createServerFn({method:'POST'}).validator(Payment).handler(async({data})=>{
 const user=await currentUser();if(!user||user.role!=='shopkeeper'||!user.shopId||user.shopStatus!=='active')throw new Error('Not authorized')
 const duplicate=await bindings.DB.prepare('SELECT id FROM payments WHERE shop_id=? AND idempotency_key=?').bind(user.shopId,data.idempotencyKey).first()
 if(duplicate)return {success:true}
 const order=await bindings.DB.prepare('SELECT estimated_total_paise,final_total_paise,amount_paid_paise FROM orders WHERE id=? AND shop_id=? AND status NOT IN (\'cancelled\')').bind(data.orderId,user.shopId).first<{estimated_total_paise:number;final_total_paise:number|null;amount_paid_paise:number}>()
 if(!order)throw new Error('Order not found.')
 const total=order.final_total_paise??order.estimated_total_paise,nextPaid=order.amount_paid_paise+data.amountPaise
 if(nextPaid>total)throw new Error('Payment is greater than the remaining balance.')
 try{
  await bindings.DB.batch([
   bindings.DB.prepare('INSERT INTO payments(id,shop_id,order_id,idempotency_key,amount_paise,method,received_by_user_id) VALUES(?,?,?,?,?,?,?)').bind(crypto.randomUUID(),user.shopId,data.orderId,data.idempotencyKey,data.amountPaise,data.method,user.id),
   bindings.DB.prepare(`UPDATE orders SET amount_paid_paise=(SELECT COALESCE(SUM(p.amount_paise),0) FROM payments p WHERE p.shop_id=? AND p.order_id=?),payment_status=CASE WHEN (SELECT COALESCE(SUM(p.amount_paise),0) FROM payments p WHERE p.shop_id=? AND p.order_id=?)>=COALESCE(final_total_paise,estimated_total_paise) THEN 'paid' WHEN (SELECT COALESCE(SUM(p.amount_paise),0) FROM payments p WHERE p.shop_id=? AND p.order_id=?)>0 THEN 'partial' ELSE 'unpaid' END,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND shop_id=?`).bind(user.shopId,data.orderId,user.shopId,data.orderId,user.shopId,data.orderId,data.orderId,user.shopId),
   bindings.DB.prepare('INSERT INTO audit_events(id,actor_user_id,shop_id,action,entity_type,entity_id,after_json) VALUES(?,?,?,?,?,?,?)').bind(crypto.randomUUID(),user.id,user.shopId,'order.payment.recorded','payment',data.orderId,JSON.stringify({amountPaise:data.amountPaise,method:data.method})),
  ])
 }catch(error){const retried=await bindings.DB.prepare('SELECT id FROM payments WHERE shop_id=? AND idempotency_key=?').bind(user.shopId,data.idempotencyKey).first();if(retried)return {success:true};throw error}
 const result=await bindings.DB.prepare('SELECT amount_paid_paise,payment_status FROM orders WHERE id=? AND shop_id=?').bind(data.orderId,user.shopId).first<{amount_paid_paise:number;payment_status:string}>()
 return {success:true,paymentStatus:result?.payment_status,amountPaidPaise:result?.amount_paid_paise}
})

const FileId=z.object({uploadId:z.string().uuid()})
export const getShopOrderFile=createServerFn({method:'GET',strict:false}).validator(FileId).handler(async({data})=>{
 const user=await currentUser();if(!user||user.role!=='shopkeeper'||!user.shopId||user.shopStatus!=='active')throw new Error('Not authorized')
 const file=await bindings.DB.prepare(`SELECT u.object_key,u.original_filename,u.mime_type FROM uploads u JOIN order_items i ON i.upload_id=u.id AND i.shop_id=u.shop_id JOIN orders o ON o.id=i.order_id AND o.shop_id=i.shop_id WHERE u.id=? AND u.shop_id=? AND u.deleted_at IS NULL AND o.status NOT IN ('completed','cancelled')`).bind(data.uploadId,user.shopId).first<{object_key:string;original_filename:string;mime_type:string}>()
 if(!file)throw new Error('File not found.')
 const object=await bindings.FILES.get(file.object_key);if(!object)throw new Error('File has expired.')
 const filename=file.original_filename.replace(/["\\\r\n]/g,'_')
 return new Response(object.body,{headers:{'Content-Type':file.mime_type,'Content-Disposition':`inline; filename="${filename}"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
})
