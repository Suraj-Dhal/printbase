import { createFileRoute } from '@tanstack/react-router'
import { bindings } from '../lib/cloudflare.server'
import { currentUser } from '../lib/security.server'

export const Route=createFileRoute('/api/shop-live')({server:{handlers:{GET:async({request})=>{
 const user=await currentUser()
 if(!user||user.role!=='shopkeeper'||!user.shopId||user.shopStatus!=='active')return new Response('Unauthorized',{status:401})
 if(request.headers.get('Upgrade')!=='websocket')return new Response('WebSocket upgrade required',{status:426})
 const room=bindings.SHOP_LIVE.idFromName(user.shopId)
 return bindings.SHOP_LIVE.get(room).fetch(new Request('https://shop-live/connect',{headers:{Upgrade:'websocket'}}))
}}}})
