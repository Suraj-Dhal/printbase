import { env } from 'cloudflare:workers'

type Bindings = { DB: D1Database; FILES: R2Bucket; SHOP_LIVE: DurableObjectNamespace; APP_URL: string; SESSION_TTL_SECONDS: string }
export const bindings = env as unknown as Bindings
