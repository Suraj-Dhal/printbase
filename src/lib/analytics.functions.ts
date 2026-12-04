import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { bindings } from './cloudflare.server'
import { currentUser } from './security.server'
const Range = z.object({from:z.iso.date(),to:z.iso.date()})

export const getShopWorkspace = createServerFn({method:'GET'}).handler(async () => {
  const user = await currentUser()
  if (!user || user.role !== 'shopkeeper' || !user.shopId || user.shopStatus !== 'active') throw new Error('Not authorized')
  const shop = await bindings.DB.prepare(`SELECT s.id,s.name,s.slug,s.city,s.status,s.retention_hours,
      ss.default_color_mode,ss.default_sides,ss.default_pages_per_sheet,ss.minimum_charge_paise
    FROM shops s JOIN shop_settings ss ON ss.shop_id=s.id WHERE s.id=? AND s.status='active'`).bind(user.shopId).first()
  if (!shop) throw new Error('Shop is not active.')

  const metrics = await bindings.DB.prepare(`SELECT
      SUM(CASE WHEN date(created_at,'+330 minutes')=date('now','+330 minutes') THEN 1 ELSE 0 END) AS orders_today,
      SUM(CASE WHEN date(created_at,'+330 minutes')=date('now','+330 minutes','-1 day') THEN 1 ELSE 0 END) AS orders_yesterday,
      SUM(CASE WHEN date(created_at,'+330 minutes')=date('now','+330 minutes') THEN amount_paid_paise ELSE 0 END) AS revenue_today_paise,
      SUM(CASE WHEN date(created_at,'+330 minutes')=date('now','+330 minutes','-1 day') THEN amount_paid_paise ELSE 0 END) AS revenue_yesterday_paise,
      SUM(CASE WHEN status NOT IN ('completed','cancelled') THEN 1 ELSE 0 END) AS open_orders,
      SUM(CASE WHEN status='submitted' THEN 1 ELSE 0 END) AS new_orders,
      SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completed_orders,
      SUM(CASE WHEN date(created_at,'+330 minutes')>=date('now','+330 minutes','-29 days') THEN discount_total_paise ELSE 0 END) AS discounts_paise,
      SUM(CASE WHEN date(created_at,'+330 minutes')>=date('now','+330 minutes','-29 days') THEN amount_paid_paise ELSE 0 END) AS collected_paise,
      COALESCE(AVG(CASE WHEN status='completed' THEN COALESCE(final_total_paise,estimated_total_paise) END),0) AS average_order_paise
    FROM orders WHERE shop_id=?`).bind(user.shopId).first<Record<string, number>>()

  const [printed, daily, mix, orders, pricing, customers] = await Promise.all([
    bindings.DB.prepare(`SELECT COALESCE(SUM(oi.copies * COALESCE(u.page_count,1)),0) AS pages_today
      FROM audit_events e JOIN orders o ON o.id=e.entity_id AND o.shop_id=e.shop_id
      JOIN order_items oi ON oi.order_id=o.id AND oi.shop_id=o.shop_id
      JOIN uploads u ON u.id=oi.upload_id AND u.shop_id=oi.shop_id
      WHERE e.shop_id=? AND e.action='order.printed' AND date(e.created_at,'+330 minutes')=date('now','+330 minutes')`).bind(user.shopId).first<{pages_today:number}>(),
    bindings.DB.prepare(`SELECT date(o.created_at,'+330 minutes') AS day,COUNT(DISTINCT o.id) AS orders,
        COALESCE(SUM(o.amount_paid_paise),0) AS collected_paise
      FROM orders o WHERE o.shop_id=? AND date(o.created_at,'+330 minutes')>=date('now','+330 minutes','-6 days')
      GROUP BY date(o.created_at,'+330 minutes') ORDER BY day`).bind(user.shopId).all(),
    bindings.DB.prepare(`SELECT oi.color_mode,oi.sides,COUNT(*) AS jobs,COALESCE(SUM(oi.copies),0) AS copies,
        COALESCE(SUM(oi.copies*COALESCE(u.page_count,1)),0) AS pages
      FROM order_items oi JOIN orders o ON o.id=oi.order_id AND o.shop_id=oi.shop_id
      JOIN uploads u ON u.id=oi.upload_id AND u.shop_id=oi.shop_id
      WHERE oi.shop_id=? AND date(o.created_at,'+330 minutes')>=date('now','+330 minutes','-29 days')
      GROUP BY oi.color_mode,oi.sides ORDER BY pages DESC`).bind(user.shopId).all(),
    bindings.DB.prepare(`SELECT o.id,o.order_number,o.customer_name,o.customer_phone,o.status,o.estimated_total_paise,
        o.final_total_paise,o.discount_total_paise,o.amount_paid_paise,o.payment_status,o.created_at,o.updated_at,
        COUNT(DISTINCT oi.id) AS file_count,COALESCE(SUM(COALESCE(u.page_count,1)*oi.copies),0) AS page_count
      FROM orders o LEFT JOIN order_items oi ON oi.order_id=o.id AND oi.shop_id=o.shop_id
      LEFT JOIN uploads u ON u.id=oi.upload_id AND u.shop_id=oi.shop_id
      WHERE o.shop_id=? GROUP BY o.id ORDER BY o.created_at DESC LIMIT 200`).bind(user.shopId).all(),
    bindings.DB.prepare('SELECT id,paper_size,color_mode,sides,price_per_side_paise FROM pricing_rules WHERE shop_id=? ORDER BY paper_size,color_mode,sides').bind(user.shopId).all(),
    bindings.DB.prepare(`SELECT COALESCE(NULLIF(customer_phone,''),NULLIF(customer_name,''),'Walk-in customer') AS customer_key,
        COALESCE(MAX(NULLIF(customer_name,'')),'Walk-in customer') AS name,
        COALESCE(MAX(NULLIF(customer_phone,'')),'—') AS phone,COUNT(*) AS orders,
        COALESCE(SUM(amount_paid_paise),0) AS paid,MAX(created_at) AS last
      FROM orders WHERE shop_id=? GROUP BY customer_key ORDER BY last DESC LIMIT 5000`).bind(user.shopId).all(),
  ])
  const settings = await bindings.DB.prepare('SELECT default_color_mode,default_sides,default_pages_per_sheet,minimum_charge_paise FROM shop_settings WHERE shop_id=?').bind(user.shopId).first()
  return {
    shop,
    metrics: {...metrics, pages_today: printed?.pages_today || 0},
    daily: daily.results,
    mix: mix.results,
    orders: orders.results,
    pricing: pricing.results,
    customers: customers.results,
    settings: {...settings, retention_hours: (shop as {retention_hours:number}).retention_hours},
    localDate: (await bindings.DB.prepare("SELECT date('now','+330 minutes') AS day").first<{day:string}>())?.day,
  }
})

export const getShopAnalytics = createServerFn({method:'GET'}).validator(Range).handler(async ({data}) => {
  const user=await currentUser()
  if(!user || user.role!=='shopkeeper' || !user.shopId || user.shopStatus!=='active') throw new Error('Not authorized')
  const [summary,daily,mix,statusCounts]=await Promise.all([
    bindings.DB.prepare(`SELECT COUNT(*) AS order_count,
      SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completed_count,
      SUM(CASE WHEN status NOT IN ('completed','cancelled') THEN 1 ELSE 0 END) AS open_count,
      SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) AS cancelled_count,
      COALESCE(SUM(amount_paid_paise),0) AS revenue_paise,
      COALESCE(SUM(discount_total_paise),0) AS discounts_paise,
      COALESCE(AVG(CASE WHEN status='completed' THEN COALESCE(final_total_paise,estimated_total_paise) END),0) AS average_order_paise
      FROM orders WHERE shop_id=? AND date(created_at,'+330 minutes')>=? AND date(created_at,'+330 minutes')<=?`).bind(user.shopId,data.from,data.to).first<Record<string,number>>(),
    bindings.DB.prepare(`SELECT date(created_at,'+330 minutes') AS day,COUNT(*) AS order_count,COALESCE(SUM(amount_paid_paise),0) AS revenue_paise
      FROM orders WHERE shop_id=? AND date(created_at,'+330 minutes')>=? AND date(created_at,'+330 minutes')<=?
      GROUP BY date(created_at,'+330 minutes') ORDER BY day`).bind(user.shopId,data.from,data.to).all(),
    bindings.DB.prepare(`SELECT oi.color_mode,oi.sides,COUNT(*) AS jobs,COALESCE(SUM(oi.copies*COALESCE(u.page_count,1)),0) AS pages
      FROM order_items oi JOIN orders o ON o.id=oi.order_id AND o.shop_id=oi.shop_id JOIN uploads u ON u.id=oi.upload_id AND u.shop_id=oi.shop_id
      WHERE oi.shop_id=? AND date(o.created_at,'+330 minutes')>=? AND date(o.created_at,'+330 minutes')<=?
      GROUP BY oi.color_mode,oi.sides ORDER BY pages DESC`).bind(user.shopId,data.from,data.to).all(),
    bindings.DB.prepare(`SELECT status,COUNT(*) AS count FROM orders
      WHERE shop_id=? AND date(created_at,'+330 minutes')>=? AND date(created_at,'+330 minutes')<=?
      GROUP BY status`).bind(user.shopId,data.from,data.to).all(),
  ])
  return {...summary,daily:daily.results,mix:mix.results,status_counts:statusCounts.results}
})

const OrdersQuery=Range.extend({status:z.enum(['all','submitted','reviewing','confirmed','printing','printed','completed','cancelled']).default('all'),limit:z.number().int().min(1).max(5000).default(500)})
export const getShopOrders=createServerFn({method:'GET'}).validator(OrdersQuery).handler(async({data})=>{
 const user=await currentUser();if(!user||user.role!=='shopkeeper'||!user.shopId||user.shopStatus!=='active')throw new Error('Not authorized')
 const statusClause=data.status==='all'?'':' AND o.status=?'
 const statement=bindings.DB.prepare(`SELECT o.id,o.order_number,o.customer_name,o.customer_phone,o.status,o.estimated_total_paise,o.final_total_paise,o.discount_total_paise,o.amount_paid_paise,o.payment_status,o.created_at,
   (SELECT COUNT(*) FROM order_items oi WHERE oi.shop_id=o.shop_id AND oi.order_id=o.id) AS file_count,
   (SELECT COALESCE(SUM(COALESCE(u.page_count,1)*oi.copies),0) FROM order_items oi JOIN uploads u ON u.id=oi.upload_id AND u.shop_id=oi.shop_id WHERE oi.shop_id=o.shop_id AND oi.order_id=o.id) AS page_count
   FROM orders o WHERE o.shop_id=? AND date(o.created_at,'+330 minutes')>=? AND date(o.created_at,'+330 minutes')<=?${statusClause} ORDER BY o.created_at DESC LIMIT ?`)
 const query=data.status==='all'?statement.bind(user.shopId,data.from,data.to,data.limit):statement.bind(user.shopId,data.from,data.to,data.status,data.limit)
 return (await query.all()).results
})

export const exportShopOrders=createServerFn({method:'GET'}).validator(Range).handler(async({data})=>{
 const user=await currentUser();if(!user||user.role!=='shopkeeper'||!user.shopId||user.shopStatus!=='active')throw new Error('Not authorized')
 const rows=await bindings.DB.prepare(`SELECT o.order_number,o.customer_name,o.customer_phone,o.status,o.estimated_total_paise,o.final_total_paise,o.discount_total_paise,o.amount_paid_paise,o.payment_status,o.created_at,
   (SELECT COUNT(*) FROM order_items oi WHERE oi.shop_id=o.shop_id AND oi.order_id=o.id) AS file_count,
   (SELECT COALESCE(SUM(oi.copies),0) FROM order_items oi WHERE oi.shop_id=o.shop_id AND oi.order_id=o.id) AS copies
   FROM orders o WHERE o.shop_id=? AND o.created_at>=? AND o.created_at<date(?, '+1 day') ORDER BY o.created_at DESC LIMIT 5000`).bind(user.shopId,data.from,data.to).all()
 return rows.results
})

export const getAgentAnalytics=createServerFn({method:'GET'}).handler(async()=>{
 const user=await currentUser();if(!user||user.role!=='agent')throw new Error('Not authorized')
 const [summary,daily]=await Promise.all([
  bindings.DB.prepare(`SELECT COUNT(DISTINCT s.id) AS onboarded_shops,
    COALESCE(SUM(CASE WHEN s.status='active' THEN 1 ELSE 0 END),0) AS active_shops,
    SUM(CASE WHEN date(s.created_at,'+330 minutes')>=date('now','+330 minutes','-29 days') THEN 1 ELSE 0 END) AS new_shops_last_30_days,
    (SELECT COUNT(*) FROM orders o JOIN shops owned ON owned.id=o.shop_id WHERE owned.onboarded_by_user_id=? AND date(o.created_at,'+330 minutes')>=date('now','+330 minutes','-29 days')) AS orders_last_30_days,
    (SELECT COALESCE(SUM(o.amount_paid_paise),0) FROM orders o JOIN shops owned ON owned.id=o.shop_id WHERE owned.onboarded_by_user_id=? AND date(o.created_at,'+330 minutes')>=date('now','+330 minutes','-29 days')) AS collected_paise_last_30_days
    FROM shops s WHERE s.onboarded_by_user_id=?`).bind(user.id,user.id,user.id).first<Record<string,number>>(),
  bindings.DB.prepare(`SELECT date(o.created_at,'+330 minutes') AS day,COUNT(DISTINCT o.id) AS orders,COALESCE(SUM(o.amount_paid_paise),0) AS collected_paise
    FROM orders o JOIN shops s ON s.id=o.shop_id WHERE s.onboarded_by_user_id=?
    AND date(o.created_at,'+330 minutes')>=date('now','+330 minutes','-6 days')
    GROUP BY date(o.created_at,'+330 minutes') ORDER BY day`).bind(user.id).all(),
 ])
 return {...summary,daily:daily.results}
})

export const getPlatformAnalytics=createServerFn({method:'GET'}).handler(async()=>{
 const user=await currentUser();if(!user||user.role!=='super_admin')throw new Error('Not authorized')
 const [summary,daily]=await Promise.all([
 bindings.DB.prepare(`SELECT
   (SELECT COUNT(*) FROM shops) AS total_shops,
   (SELECT COUNT(*) FROM shops WHERE status='active') AS active_shops,
   (SELECT COUNT(*) FROM shops WHERE created_at>=date('now','-30 day')) AS new_shops_last_30_days,
   (SELECT COUNT(*) FROM users WHERE role='agent' AND status='active') AS active_agents,
   (SELECT COUNT(*) FROM orders WHERE created_at>=date('now','-30 day')) AS orders_last_30_days,
   (SELECT COALESCE(SUM(amount_paid_paise),0) FROM orders WHERE date(created_at,'+330 minutes')>=date('now','+330 minutes','-29 days')) AS collected_paise_last_30_days,
   (SELECT COUNT(*) FROM orders WHERE status='submitted') AS new_orders,
   (SELECT COUNT(*) FROM orders WHERE status NOT IN ('completed','cancelled')) AS open_orders`).first<Record<string,number>>(),
 bindings.DB.prepare(`SELECT date(created_at,'+330 minutes') AS day,COUNT(*) AS orders,COALESCE(SUM(amount_paid_paise),0) AS collected_paise
   FROM orders WHERE date(created_at,'+330 minutes')>=date('now','+330 minutes','-6 days') GROUP BY date(created_at,'+330 minutes') ORDER BY day`).all(),
 ])
 return {...summary,daily:daily.results}
})
