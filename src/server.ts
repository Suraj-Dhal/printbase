import app from '@tanstack/react-start/server-entry'
import { DurableObject } from 'cloudflare:workers'

export class ShopLive extends DurableObject {
  async fetch(request: Request) {
    if(request.method==='POST'){
      const message=await request.text()
      for(const socket of this.ctx.getWebSockets())socket.send(message)
      return new Response('sent')
    }
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('WebSocket required', { status: 426 })
    const pair = new WebSocketPair()
    this.ctx.acceptWebSocket(pair[1])
    return new Response(null, { status: 101, webSocket: pair[1] })
  }
}

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env) {
    const expired=await env.DB.prepare(`SELECT id,object_key FROM uploads WHERE deleted_at IS NULL AND expires_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now') AND (attached_order_id IS NULL OR EXISTS(SELECT 1 FROM orders o WHERE o.id=uploads.attached_order_id AND o.status IN ('completed','cancelled'))) LIMIT 500`).all<{id:string;object_key:string}>()
    for(const upload of expired.results){
      await env.FILES.delete(upload.object_key)
      await env.DB.prepare("UPDATE uploads SET deleted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND deleted_at IS NULL").bind(upload.id).run()
    }
    await env.DB.prepare("DELETE FROM sessions WHERE expires_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now')").run()
    await env.DB.prepare('DELETE FROM public_rate_limits WHERE window_minute<?').bind(Math.floor(Date.now()/60000)-1440).run()
  },
}
