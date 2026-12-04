import { createFileRoute } from '@tanstack/react-router'
import { bindings } from '../lib/cloudflare.server'
import { currentUser } from '../lib/security.server'

export const Route=createFileRoute('/api/shop-file/$uploadId')({server:{handlers:{GET:async({params})=>{
  const user=await currentUser()
  if(!user||user.role!=='shopkeeper'||!user.shopId||user.shopStatus!=='active')return new Response('Unauthorized',{status:401})
  const file=await bindings.DB.prepare(`SELECT u.object_key,u.original_filename,u.mime_type FROM uploads u
    JOIN order_items i ON i.upload_id=u.id AND i.shop_id=u.shop_id
    JOIN orders o ON o.id=i.order_id AND o.shop_id=i.shop_id
    WHERE u.id=? AND u.shop_id=? AND u.deleted_at IS NULL AND u.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')
    LIMIT 1`).bind(params.uploadId,user.shopId).first<{object_key:string;original_filename:string;mime_type:string}>()
  if(!file)return new Response('File not found or expired',{status:404})
  const object=await bindings.FILES.get(file.object_key)
  if(!object)return new Response('File not found',{status:404})
  const filename=file.original_filename.replace(/["\\\r\n]/g,'_')
  return new Response(object.body,{headers:{'Content-Type':file.mime_type,'Content-Disposition':`inline; filename="${filename}"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}})
}}}})
