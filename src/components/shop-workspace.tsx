import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Activity, ArrowRight, Check, ChevronDown, CircleHelp, Download, FileText, LayoutDashboard, LogOut, Printer, QrCode, Search, Settings2, ShoppingBag, SlidersHorizontal, WalletCards } from 'lucide-react'
import { Link, useRouter } from '@tanstack/react-router'
import { QRCodeSVG } from 'qrcode.react'
import { getShopAnalytics, getShopOrders, getShopWorkspace, exportShopOrders } from '../lib/analytics.functions'
import { changeOwnPassword, signOut } from '../lib/auth.functions'
import { updateShopConfiguration } from '../lib/admin.functions'
import { getShopOrderItems, recordOrderPayment, setOrderFinalPrice, updateOrderItemSettings, updateOrderStatus } from '../lib/orders.functions'
import { setShopPricing } from '../lib/pricing.functions'
import { MARGIN_LABEL, normalizePrintConfig, summarizePrintConfig, type ColorMode, type MarginMode, type NormalizedPrintConfig, type Orientation, type PagesPerSheet, type PaperSize, type ScaleMode, type SidesMode } from '../lib/print-config'
import { QrCard } from './qr-card'
import { PdfPreview } from './pdf-preview'
import { PrintCustomizer } from './print-customizer'

type Workspace = Awaited<ReturnType<typeof getShopWorkspace>>
type Order = Workspace['orders'][number]
type ShopOrderItem = Awaited<ReturnType<typeof getShopOrderItems>>[number]
type Section = 'Overview'|'Orders'|'Print queue'|'Analytics'|'Customers'|'Pricing & services'|'Shop QR'|'Settings'
export const SHOP_SECTIONS = [
  { slug: 'overview', label: 'Overview' },
  { slug: 'orders', label: 'Orders' },
  { slug: 'print-queue', label: 'Print queue' },
  { slug: 'analytics', label: 'Analytics' },
  { slug: 'customers', label: 'Customers' },
  { slug: 'pricing', label: 'Pricing & services' },
  { slug: 'qr', label: 'Shop QR' },
  { slug: 'settings', label: 'Settings' },
] as const
export type ShopSectionSlug = (typeof SHOP_SECTIONS)[number]['slug']
const slugToSection: Record<ShopSectionSlug, Section> = {
  overview: 'Overview',
  orders: 'Orders',
  'print-queue': 'Print queue',
  analytics: 'Analytics',
  customers: 'Customers',
  pricing: 'Pricing & services',
  qr: 'Shop QR',
  settings: 'Settings',
}
const sectionToSlug: Record<Section, ShopSectionSlug> = {
  Overview: 'overview',
  Orders: 'orders',
  'Print queue': 'print-queue',
  Analytics: 'analytics',
  Customers: 'customers',
  'Pricing & services': 'pricing',
  'Shop QR': 'qr',
  Settings: 'settings',
}
export function getShopSectionLabel(slug?: ShopSectionSlug): Section {
  return (slug && slugToSection[slug]) || 'Overview'
}
const money = (value:unknown) => `₹${(Number(value||0)/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}`
const dates = (end:string,count:number) => { const date=new Date(`${end}T00:00:00Z`);date.setUTCDate(date.getUTCDate()-count);return date.toISOString().slice(0,10) }
const statusLabel:Record<string,string>={submitted:'New',reviewing:'Reviewing',confirmed:'Ready',printing:'Printing',printed:'Printed',completed:'Completed',cancelled:'Cancelled'}
const transitions:Record<string,string[]>={submitted:['reviewing','cancelled'],reviewing:['confirmed','cancelled'],confirmed:['printing','cancelled'],printing:['printed','cancelled'],printed:['completed'],completed:[],cancelled:[]}

export function ShopWorkspace({user,workspace,sectionSlug='overview'}:{user:{id:string;fullName:string};workspace:Workspace;sectionSlug?:ShopSectionSlug}) {
  const router=useRouter()
  const section:Section=getShopSectionLabel(sectionSlug)
  const [query,setQuery]=useState('')
  const [status,setStatus]=useState('all')
  const [selected,setSelected]=useState<Order|null>(null)
  const [items,setItems]=useState<ShopOrderItem[]>([])
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [passwordMessage,setPasswordMessage]=useState('')
  const [from,setFrom]=useState(dates(workspace.localDate||new Date().toISOString().slice(0,10),29))
  const [to,setTo]=useState(workspace.localDate||new Date().toISOString().slice(0,10))
  const [rangeAnalytics,setRangeAnalytics]=useState<any>(null)
  const [orderRecords,setOrderRecords]=useState<any[]>(workspace.orders as any[])
  const [settings,setSettings]=useState({retentionHours:Number(workspace.settings.retention_hours),defaultColorMode:String(workspace.settings.default_color_mode),defaultSides:String(workspace.settings.default_sides),defaultPagesPerSheet:Number(workspace.settings.default_pages_per_sheet),minimumChargePaise:Number(workspace.settings.minimum_charge_paise)})
  const [pricingDraft,setPricingDraft]=useState<Record<string,string>>(()=>Object.fromEntries(workspace.pricing.map((rule:any)=>[rule.id,String(Number(rule.price_per_side_paise)/100)])))
  const [origin,setOrigin]=useState('https://printbase.in')

  useEffect(()=>{setOrigin(window.location.origin)},[])
  useEffect(()=>{document.title=`${section} · ${String(workspace.shop.name)} — Printbase`},[section,workspace.shop.name])

  useEffect(()=>{let stopped=false,socket:WebSocket|undefined,retry:ReturnType<typeof setTimeout>|undefined;const connect=()=>{if(stopped)return;socket=new WebSocket(`${location.protocol==='https:'?'wss:':'ws:'}//${location.host}/api/shop-live`);socket.onmessage=()=>{if(!stopped)void router.invalidate()};socket.onclose=()=>{if(!stopped)retry=setTimeout(connect,3000)}};connect();const sync=setInterval(()=>void router.invalidate(),30000);return()=>{stopped=true;if(retry)clearTimeout(retry);clearInterval(sync);socket?.close()}},[router])
  useEffect(()=>{let active=true;getShopAnalytics({data:{from,to}}).then(value=>{if(active)setRangeAnalytics(value)}).catch(error=>{if(active)setMessage(error instanceof Error?error.message:'Could not load analytics.')});return()=>{active=false}},[from,to])
  useEffect(()=>{let active=true;getShopOrders({data:{from,to,status:status as any,limit:5000}}).then(value=>{if(active)setOrderRecords(value as any[])}).catch(error=>{if(active)setMessage(error instanceof Error?error.message:'Could not load orders.')});return()=>{active=false}},[from,to,status])

  const visibleOrders=useMemo(()=>orderRecords.filter((order:any)=>{
    const matchesStatus=status==='all'||order.status===status
    const text=`${order.order_number} ${order.customer_name||''} ${order.customer_phone||''}`.toLowerCase()
    const matchesQuery=text.includes(query.toLowerCase())
    const matchesQueue=section!=='Print queue'||!['completed','cancelled'].includes(order.status)
    return matchesStatus&&matchesQuery&&matchesQueue
  }),[orderRecords,query,status,section])

  async function openOrder(order:Order){setSelected(order);setMessage('');try{setItems(await getShopOrderItems({data:{orderId:order.id}}))}catch(error){setItems([]);setMessage(error instanceof Error?error.message:'Could not load order details.')}}
  async function refresh(){await router.invalidate()}
  async function changeStatus(order:Order,next:string){setBusy(true);setMessage('');try{await updateOrderStatus({data:{orderId:order.id,status:next as 'reviewing'|'confirmed'|'printing'|'printed'|'completed'|'cancelled'}});if(selected?.id===order.id)setSelected({...selected,status:next} as Order);await refresh()}catch(error){setMessage(error instanceof Error?error.message:'Could not update order status.')}finally{setBusy(false)}}
  async function saveFinalPrice(event:FormEvent<HTMLFormElement>){event.preventDefault();if(!selected)return;const form=new FormData(event.currentTarget),paise=Math.round(Number(form.get('amount'))*100),discount=Math.max(0,Number(selected.estimated_total_paise)-paise);setBusy(true);try{await setOrderFinalPrice({data:{orderId:selected.id,finalTotalPaise:paise,discountPaise:discount,reason:String(form.get('reason')||'')||undefined}});setMessage('Final amount saved. The original estimate remains on the order.');await refresh()}catch(error){setMessage(error instanceof Error?error.message:'Could not update the final amount.')}finally{setBusy(false)}}
  async function savePayment(event:FormEvent<HTMLFormElement>){event.preventDefault();if(!selected)return;const form=new FormData(event.currentTarget);setBusy(true);try{await recordOrderPayment({data:{orderId:selected.id,idempotencyKey:crypto.randomUUID(),amountPaise:Math.round(Number(form.get('amount'))*100),method:String(form.get('method')) as 'cash'|'upi'|'other'}});setMessage('Payment recorded.');await refresh()}catch(error){setMessage(error instanceof Error?error.message:'Could not record payment.')}finally{setBusy(false)}}
  async function saveItemSettings(item:ShopOrderItem,draft:ItemDraft){if(!selected)return;setBusy(true);try{await updateOrderItemSettings({data:{orderId:selected.id,uploadId:item.upload_id,copies:draft.copies,paperSize:draft.paperSize,orientation:draft.orientation,colorMode:draft.colorMode,sides:draft.sides,pagesPerSheet:draft.pagesPerSheet,pageRange:draft.config.pageRange||null,printConfig:draft.config}});setItems(await getShopOrderItems({data:{orderId:selected.id}}));setMessage('Print settings saved. The customer estimate is preserved; update the final price if the total changes.');await refresh()}catch(error){setMessage(error instanceof Error?error.message:'Could not save print settings.')}finally{setBusy(false)}}
  async function saveSettings(event:FormEvent<HTMLFormElement>){event.preventDefault();setBusy(true);setMessage('');try{await updateShopConfiguration({data:{shopId:workspace.shop.id,retentionHours:settings.retentionHours,defaultColorMode:settings.defaultColorMode as 'bw'|'color',defaultSides:settings.defaultSides as 'single'|'double',defaultPagesPerSheet:settings.defaultPagesPerSheet as 1|2|4|6,minimumChargePaise:settings.minimumChargePaise}});setMessage('Shop settings saved.');await refresh()}catch(error){setMessage(error instanceof Error?error.message:'Could not save settings.')}finally{setBusy(false)}}
  async function savePassword(event:FormEvent<HTMLFormElement>){event.preventDefault();const form=new FormData(event.currentTarget),newPassword=String(form.get('newPassword')),confirm=String(form.get('confirmPassword'));if(newPassword!==confirm){setPasswordMessage('New passwords do not match.');return}setBusy(true);setPasswordMessage('');try{await changeOwnPassword({data:{currentPassword:String(form.get('currentPassword')),newPassword}});event.currentTarget.reset();setPasswordMessage('Password changed. You are still signed in on this device.')}catch(error){setPasswordMessage(error instanceof Error?error.message:'Could not change password.')}finally{setBusy(false)}}
  async function savePrice(rule:any){setBusy(true);setMessage('');try{await setShopPricing({data:{paperSize:rule.paper_size as 'A4'|'A3'|'A5'|'Letter',colorMode:rule.color_mode as 'bw'|'color',sides:rule.sides as 'single'|'double',pricePerSidePaise:Math.round(Number(pricingDraft[rule.id])*100)}});setMessage('Price saved.');await refresh()}catch(error){setMessage(error instanceof Error?error.message:'Could not save price.')}finally{setBusy(false)}}
  async function downloadReport(){setBusy(true);try{const rows=await exportShopOrders({data:{from,to}});const keys=rows.length?Object.keys(rows[0] as object):[];const csv=[keys.join(','),...rows.map((row:any)=>keys.map(key=>`"${String(row[key]??'').replaceAll('"','""')}"`).join(','))].join('\n');const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));link.download=`printbase-orders-${from}-to-${to}.csv`;link.click();URL.revokeObjectURL(link.href)}catch(error){setMessage(error instanceof Error?error.message:'Could not export orders.')}finally{setBusy(false)}}

  const nav: [string,Section,typeof LayoutDashboard][]=[['WORKSPACE','Overview',LayoutDashboard],['WORKSPACE','Orders',ShoppingBag],['WORKSPACE','Print queue',Printer],['INSIGHTS','Analytics',Activity],['INSIGHTS','Customers',WalletCards],['MANAGE','Pricing & services',WalletCards],['MANAGE','Shop QR',QrCode],['MANAGE','Settings',Settings2]]
  const daily=Array.from({length:7},(_,index)=>{const day=dates(workspace.localDate||new Date().toISOString().slice(0,10),6-index);return (workspace.daily as any[]).find(row=>row.day===day)||{day,orders:0,collected_paise:0}})
  const customerRows=workspace.customers as any[]

  return <div className="workspace-shell">
    <aside className="workspace-sidebar"><Link to="/" search={{}} className="workspace-brand" onClick={()=>setMessage('')}><span><Printer size={18}/></span>printbase</Link><div className="workspace-shop"><div className="workspace-shop-mark">{workspace.shop.name.slice(0,1).toUpperCase()}</div><div><strong>{workspace.shop.name}</strong><small>{workspace.shop.city||'Print shop'}</small></div><ChevronDown size={14}/></div>
      {['WORKSPACE','INSIGHTS','MANAGE'].map(group=><div className="workspace-nav-group" key={group}><small>{group}</small>{nav.filter(item=>item[0]===group).map(([,name,Icon])=>{const targetSlug=sectionToSlug[name];return <Link key={name} to="/" search={targetSlug==='overview'?{}:{section:targetSlug}} className={section===name?'selected':''} onClick={()=>setMessage('')}><Icon size={16}/>{name}{name==='Orders'&&Number(workspace.metrics.new_orders)>0&&<span>{workspace.metrics.new_orders}</span>}</Link>})}</div>)}
      <div className="workspace-sidebar-bottom"><a className="workspace-public-link" href={`/s/${workspace.shop.slug}`} target="_blank" rel="noreferrer"><QrCode size={15}/>Customer storefront <ArrowRight size={13}/></a><button className="workspace-signout" onClick={()=>void signOut().finally(()=>location.assign('/login'))}><LogOut size={15}/>Sign out</button><div className="workspace-profile"><span>{user.fullName.split(/\s+/).map(x=>x[0]).slice(0,2).join('').toUpperCase()}</span><div><strong>{user.fullName}</strong><small>Shopkeeper</small></div></div></div>
    </aside>
    <main className="workspace-main"><header className="workspace-topbar"><div><span>{workspace.shop.name}</span><b>/</b><strong>{section}</strong></div><div><span className="workspace-live"><i/>Shop active</span><Link to="/" search={{section:'qr'}} className="workspace-topbar-qr" onClick={()=>setMessage('')}><QrCode size={14}/><span>Shop QR</span></Link><a href="mailto:support@printbase.in"><CircleHelp size={15}/>Help</a></div></header>
      <div className="workspace-content">{message&&<div className="workspace-message" role="status">{message}<button onClick={()=>setMessage('')}>×</button></div>}
        {section==='Overview'&&<>
          <div className="workspace-heading"><div><div className="panel-kicker">SHOP OVERVIEW · {workspace.localDate}</div><h1>Welcome, {user.fullName.split(' ')[0]}.</h1><p>Your orders, payment records and print activity in one place.</p></div><div className="workspace-heading-actions"><Link to="/" search={{section:'qr'}} className="workspace-button secondary" onClick={()=>setMessage('')}><QrCode size={15}/> Shop QR</Link><Link to="/" search={{section:'analytics'}} className="workspace-button secondary" onClick={()=>setMessage('')}><Activity size={15}/> View analytics</Link></div></div>
          <div className="workspace-panel workspace-qr-banner"><div className="workspace-qr-thumb"><QRCodeSVG value={`${origin}/s/${workspace.shop.slug}`} size={76} fgColor="#205f49" bgColor="#ffffff" level="M" includeMargin/></div><div className="workspace-qr-copy"><div className="panel-kicker">CUSTOMER STOREFRONT QR</div><h2>{String(workspace.shop.name)}</h2><small>{`${origin}/s/${workspace.shop.slug}`}</small></div><div className="workspace-qr-actions"><Link to="/" search={{section:'qr'}} className="workspace-button" onClick={()=>setMessage('')}><QrCode size={14}/> Customize &amp; download QR</Link><a className="workspace-button secondary" href={`/s/${workspace.shop.slug}`} target="_blank" rel="noreferrer">Open storefront</a></div></div>
          <div className="workspace-metrics"><article><span>Orders today</span><strong>{Number(workspace.metrics.orders_today||0)}</strong><small>{Number(workspace.metrics.orders_yesterday||0)} yesterday</small></article><article><span>Payments received today</span><strong>{money(workspace.metrics.revenue_today_paise)}</strong><small>{money(workspace.metrics.revenue_yesterday_paise)} yesterday</small></article><article><span>Pages in completed jobs</span><strong>{Number(workspace.metrics.pages_today||0).toLocaleString('en-IN')}</strong><small>Printed or completed today</small></article><article><span>Open orders</span><strong>{Number(workspace.metrics.open_orders||0)}</strong><small>{Number(workspace.metrics.new_orders||0)} new to review</small></article></div>
          <div className="workspace-panel"><div className="workspace-panel-head"><div><div className="panel-kicker">NEEDS ATTENTION</div><h2>Print queue <span>{Number(workspace.metrics.open_orders||0)}</span></h2></div><Link to="/" search={{section:'print-queue'}} className="workspace-link" onClick={()=>setMessage('')}>Open queue <ArrowRight size={14}/></Link></div><OrdersTable orders={orderRecords.filter(order=>!['completed','cancelled'].includes(order.status)).slice(0,6)} onOpen={openOrder} onStatus={changeStatus} busy={busy}/></div>
          <div className="workspace-panel"><div className="workspace-panel-head"><div><div className="panel-kicker">RECENT ACTIVITY</div><h2>Latest orders</h2></div><Link to="/" search={{section:'orders'}} className="workspace-link" onClick={()=>setMessage('')}>Order history <ArrowRight size={14}/></Link></div><OrdersTable orders={orderRecords.slice(0,6)} onOpen={openOrder} onStatus={changeStatus} busy={busy}/></div>
        </>}
        {(section==='Orders'||section==='Print queue')&&<><div className="workspace-heading"><div><div className="panel-kicker">{section==='Print queue'?'LIVE WORK QUEUE':'ORDER HISTORY'}</div><h1>{section}</h1><p>Search orders, filter by status and open a job to review it.</p></div><button className="workspace-button secondary" disabled={busy} onClick={()=>void downloadReport()}><Download size={15}/> Export CSV</button></div><div className="workspace-filters"><label><Search size={15}/><input placeholder="Search order, name or phone" value={query} onChange={e=>setQuery(e.target.value)}/></label><select value={status} onChange={e=>setStatus(e.target.value)}><option value="all">All statuses</option>{Object.entries(statusLabel).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select><input aria-label="From date" type="date" value={from} onChange={e=>setFrom(e.target.value)}/><input aria-label="To date" type="date" value={to} onChange={e=>setTo(e.target.value)}/></div><div className="workspace-panel"><OrdersTable orders={visibleOrders as any[]} onOpen={openOrder} onStatus={changeStatus} busy={busy}/></div></>}
        {section==='Analytics'&&<><div className="workspace-heading"><div><div className="panel-kicker">BUSINESS PERFORMANCE</div><h1>Analytics</h1><p>Filter your shop’s own orders and recorded payments by date.</p></div><button className="workspace-button secondary" disabled={busy} onClick={()=>void downloadReport()}><Download size={15}/> Export CSV</button></div><div className="workspace-filters"><input aria-label="Analytics from date" type="date" value={from} onChange={e=>setFrom(e.target.value)}/><input aria-label="Analytics to date" type="date" value={to} onChange={e=>setTo(e.target.value)}/></div><div className="workspace-range"><span>Showing {from} through {to}</span><strong>{money(rangeAnalytics?.revenue_paise)} received</strong></div><div className="workspace-metrics"><article><span>Orders</span><strong>{Number(rangeAnalytics?.order_count||0)}</strong><small>{Number(rangeAnalytics?.open_count||0)} open</small></article><article><span>Completed</span><strong>{Number(rangeAnalytics?.completed_count||0)}</strong><small>{Number(rangeAnalytics?.cancelled_count||0)} cancelled</small></article><article><span>Payments received</span><strong>{money(rangeAnalytics?.revenue_paise)}</strong><small>Cash, UPI and other</small></article><article><span>Average completed order</span><strong>{money(rangeAnalytics?.average_order_paise)}</strong><small>Discounts {money(rangeAnalytics?.discounts_paise)}</small></article></div><div className="workspace-panel"><div className="workspace-panel-head"><div><div className="panel-kicker">DAILY PAYMENTS RECEIVED</div><h2>Last 7 days in this range</h2></div></div><div className="workspace-chart">{(rangeAnalytics?.daily||[]).slice(-7).map((day:any)=><div key={day.day}><div className="workspace-bar-wrap"><span>{money(day.revenue_paise)}</span><i style={{height:`${Math.max(3,Number(day.revenue_paise)/Math.max(1,...(rangeAnalytics?.daily||[]).map((entry:any)=>Number(entry.revenue_paise)))*100)}%`}}/></div><small>{day.day.slice(5)}</small><b>{day.order_count} orders</b></div>)}</div>{!rangeAnalytics?.daily?.length&&<div className="workspace-empty">No order activity in this date range.</div>}</div><div className="workspace-analytics-grid"><div className="workspace-panel"><div className="panel-kicker">ORDER STATUS</div><h2>Order outcomes</h2>{Object.entries(statusLabel).map(([key,label])=><div className="workspace-breakdown" key={key}><span>{label}</span><strong>{Number((rangeAnalytics?.status_counts as any[])?.find((row:any)=>row.status===key)?.count||0)}</strong></div>)}</div><div className="workspace-panel"><div className="panel-kicker">PRINT MIX · SELECTED RANGE</div><h2>Volume by print type</h2>{(rangeAnalytics?.mix||[]).length?(rangeAnalytics.mix as any[]).map((row:any)=><div className="workspace-breakdown" key={`${row.color_mode}-${row.sides}`}><span>{row.color_mode==='bw'?'Black & white':'Color'} · {row.sides}-sided</span><strong>{Number(row.pages).toLocaleString('en-IN')} pages</strong></div>):<div className="workspace-empty">Print volume will appear here as orders are processed.</div>}</div></div></>}
        {section==='Customers'&&<><div className="workspace-heading"><div><div className="panel-kicker">CUSTOMER HISTORY</div><h1>Customers</h1><p>Customers are grouped by phone number when provided; guest orders remain supported.</p></div></div><div className="workspace-panel"><table className="workspace-table"><thead><tr><th>CUSTOMER</th><th>PHONE</th><th>ORDERS</th><th>PAYMENTS RECORDED</th><th>LAST ORDER</th></tr></thead><tbody>{customerRows.map((row:any)=><tr key={row.phone+row.name}><td>{row.name}</td><td>{row.phone}</td><td>{row.orders}</td><td>{money(row.paid)}</td><td>{row.last.slice(0,16).replace('T',' ')}</td></tr>)}</tbody></table>{!customerRows.length&&<div className="workspace-empty">Customer activity appears here after your first order.</div>}</div></>}
        {section==='Pricing & services'&&<><div className="workspace-heading"><div><div className="panel-kicker">SHOP CONTROLLED</div><h1>Pricing & services</h1><p>Set the prices customers see when they submit an order.</p></div></div><div className="workspace-panel"><div className="workspace-panel-head"><div><div className="panel-kicker">PRICE PER BILLABLE SIDE</div><h2>Your active price list</h2></div></div>{(workspace.pricing as any[]).map(rule=><div className="workspace-price-row" key={rule.id}><div><strong>{rule.paper_size} · {rule.color_mode==='bw'?'Black & white':'Color'}</strong><small>{rule.sides}-sided</small></div><label>₹ <input type="number" min="0" step="0.01" value={pricingDraft[rule.id]??''} onChange={e=>setPricingDraft(old=>({...old,[rule.id]:e.target.value}))}/></label><button className="workspace-button" disabled={busy} onClick={()=>void savePrice(rule)}>Save price</button></div>)}{!workspace.pricing.length&&<div className="workspace-empty">No print prices have been configured yet. Ask an administrator to finish shop setup.</div>}</div></>}
        {section==='Shop QR'&&<><div className="workspace-heading"><div><div className="panel-kicker">CUSTOMER STOREFRONT</div><h1>Shop QR code</h1><p>Customize colors, text and framing, then download a print-ready PNG.</p></div></div><div className="workspace-panel"><QrCard shopName={String(workspace.shop.name)} slug={String(workspace.shop.slug)}/></div></>}
        {section==='Settings'&&<><div className="workspace-heading"><div><div className="panel-kicker">SHOP PREFERENCES</div><h1>Settings</h1><p>Set defaults for new guest orders and configure private file retention.</p></div></div><form className="workspace-panel workspace-settings" onSubmit={saveSettings}><div><label>Default color<select value={settings.defaultColorMode} onChange={e=>setSettings(old=>({...old,defaultColorMode:e.target.value}))}><option value="bw">Black & white</option><option value="color">Color</option></select></label><label>Default sides<select value={settings.defaultSides} onChange={e=>setSettings(old=>({...old,defaultSides:e.target.value}))}><option value="single">Single-sided</option><option value="double">Double-sided</option></select></label><label>Pages per sheet<select value={settings.defaultPagesPerSheet} onChange={e=>setSettings(old=>({...old,defaultPagesPerSheet:Number(e.target.value)}))}>{[1,2,4,6].map(n=><option key={n} value={n}>{n} per sheet</option>)}</select></label><label>Minimum order charge (₹)<input type="number" min="0" step="0.01" value={settings.minimumChargePaise/100} onChange={e=>setSettings(old=>({...old,minimumChargePaise:Math.round(Number(e.target.value)*100)}))}/></label><label>Private file retention (hours)<input type="number" min="1" max="8760" value={settings.retentionHours} onChange={e=>setSettings(old=>({...old,retentionHours:Number(e.target.value)}))}/></label></div><p>Files are stored privately and cleaned up according to this retention window.</p><button className="workspace-button" disabled={busy}>Save shop settings</button></form><form className="workspace-panel workspace-password-form" onSubmit={savePassword}><div className="panel-kicker">ACCOUNT SECURITY</div><h2>Change your password</h2><p>Use at least 12 characters. Other signed-in sessions will be ended.</p><label>Current password<input name="currentPassword" type="password" autoComplete="current-password" required/></label><label>New password<input name="newPassword" type="password" minLength={12} maxLength={128} autoComplete="new-password" required/></label><label>Confirm new password<input name="confirmPassword" type="password" minLength={12} maxLength={128} autoComplete="new-password" required/></label><button className="workspace-button" disabled={busy}>Change password</button>{passwordMessage&&<div className="workspace-message">{passwordMessage}</div>}</form></>}
      </div>
    </main>
    {selected&&<OrderDialog order={selected} items={items} busy={busy} message={message} onClose={()=>{setSelected(null);setMessage('')}} onStatus={next=>void changeStatus(selected,next)} onFinalPrice={saveFinalPrice} onPayment={savePayment} onItemUpdate={saveItemSettings}/>}
  </div>
}

function OrdersTable({orders,onOpen,onStatus,busy}:{orders:any[];onOpen:(order:any)=>void;onStatus:(order:any,status:string)=>void;busy:boolean}){
  return <div className="workspace-table-wrap"><table className="workspace-table"><thead><tr><th>ORDER</th><th>CUSTOMER</th><th>FILES / PAGES</th><th>ESTIMATE</th><th>PAID</th><th>STATUS</th><th>UPDATE</th></tr></thead><tbody>{orders.map(order=><tr key={order.id}><td><button className="workspace-order-open" onClick={()=>void onOpen(order)}>{order.order_number}</button><small>{order.created_at.slice(0,16).replace('T',' ')}</small></td><td>{order.customer_name||'Walk-in customer'}<small>{order.customer_phone||''}</small></td><td>{order.file_count} files · {order.page_count} pages</td><td>{money(order.estimated_total_paise)}</td><td>{money(order.amount_paid_paise)}</td><td><span className={`workspace-status ${order.status}`}>{statusLabel[order.status]||order.status}</span></td><td>{transitions[order.status]?.length?<select aria-label={`Update ${order.order_number} status`} value="" disabled={busy} onChange={e=>e.target.value&&void onStatus(order,e.target.value)}><option value="">Next step</option>{transitions[order.status].map(next=><option key={next} value={next}>{statusLabel[next]}</option>)}</select>:<span className="workspace-muted">—</span>}</td></tr>)}</tbody></table>{!orders.length&&<div className="workspace-empty">No orders match this view yet.</div>}</div>
}

type ItemDraft = {
  copies: number
  paperSize: PaperSize
  orientation: Orientation
  colorMode: ColorMode
  sides: SidesMode
  pagesPerSheet: PagesPerSheet
  config: NormalizedPrintConfig
}

function draftFromItem(item: any): ItemDraft {
  return {
    copies: Number(item.copies || 1),
    paperSize: (item.paper_size || 'A4') as PaperSize,
    orientation: (item.orientation || 'portrait') as Orientation,
    colorMode: (item.color_mode || 'bw') as ColorMode,
    sides: (item.sides || 'single') as SidesMode,
    pagesPerSheet: Number(item.pages_per_sheet || 1) as PagesPerSheet,
    config: normalizePrintConfig(item.print_config_json, item.page_range),
  }
}

function OrderDialog({order,items,busy,message,onClose,onStatus,onFinalPrice,onPayment,onItemUpdate}:{order:any;items:ShopOrderItem[];busy:boolean;message:string;onClose:()=>void;onStatus:(status:string)=>void;onFinalPrice:(event:FormEvent<HTMLFormElement>)=>void;onPayment:(event:FormEvent<HTMLFormElement>)=>void;onItemUpdate:(item:ShopOrderItem,draft:ItemDraft)=>void}){
 const [previewId,setPreviewId]=useState<string|null>(null)
 const [expandedId,setExpandedId]=useState<string|null>(null)
 const [autoPrintId,setAutoPrintId]=useState<string|null>(null)
 const [drafts,setDrafts]=useState<Record<string,ItemDraft>>({})
 const [showGlobalBar,setShowGlobalBar]=useState(false)
 const [globalOverride,setGlobalOverride]=useState<{paperSize:PaperSize;orientation:Orientation;colorMode:ColorMode;sides:SidesMode;pagesPerSheet:PagesPerSheet;marginMode:MarginMode;scaleMode:ScaleMode}>({paperSize:'A4',orientation:'portrait',colorMode:'bw',sides:'single',pagesPerSheet:1,marginMode:'default',scaleMode:'fit'})
 const readyPrintRef=useRef<(()=>void)|null>(null)
 const registerPrint=useCallback((fn:(()=>void)|null)=>{readyPrintRef.current=fn},[])
 const clearAutoPrint=useCallback(()=>setAutoPrintId(null),[])

 useEffect(()=>{
  const next:Record<string,ItemDraft>={}
  for(const item of items as any[])next[item.upload_id]=draftFromItem(item)
  setDrafts(next)
  const first=(items as any[])[0]
  if(first){
   const d=draftFromItem(first)
   setGlobalOverride({paperSize:d.paperSize,orientation:d.orientation,colorMode:d.colorMode,sides:d.sides,pagesPerSheet:d.pagesPerSheet,marginMode:d.config.marginMode,scaleMode:d.config.scaleMode})
  }
 },[items])

 function patchDraft(uploadId:string,item:any,patch:Partial<ItemDraft>){
  setDrafts(old=>{
   const base=old[uploadId]||draftFromItem(item)
   return {...old,[uploadId]:{...base,...patch}}
  })
 }

 function applyGlobalToDrafts(){
  setDrafts(old=>{
   const next:Record<string,ItemDraft>={}
   for(const item of items as any[]){
    const base=old[item.upload_id]||draftFromItem(item)
    next[item.upload_id]={
     ...base,
     paperSize:globalOverride.paperSize,
     orientation:globalOverride.orientation,
     colorMode:globalOverride.colorMode,
     sides:globalOverride.sides,
     pagesPerSheet:globalOverride.pagesPerSheet,
     config:{...base.config,marginMode:globalOverride.marginMode,scaleMode:globalOverride.scaleMode},
    }
   }
   return next
  })
 }

 const steps=['Review job','Confirm details','Print files','Mark printed','Complete order']
 const currentStep=Math.max(0,['submitted','reviewing','confirmed','printing','printed','completed','cancelled'].indexOf(order.status))
 const stepIndex=Math.min(currentStep,4)
 const next:Record<string,{status:string;label:string}>={submitted:{status:'reviewing',label:'Start review'},reviewing:{status:'confirmed',label:'Confirm order'},confirmed:{status:'printing',label:'Start printing'},printing:{status:'printed',label:'Mark printed'},printed:{status:'completed',label:'Complete order'}}
 const active=next[order.status]
 return <div className="workspace-modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><section className="workspace-order-dialog"><button className="workspace-close" onClick={onClose} aria-label="Close order">×</button><div className="panel-kicker">SIMPLE PRINT FLOW</div><h2>{order.order_number}</h2><p>{order.customer_name||'Walk-in customer'} · {order.customer_phone||'No phone provided'}</p><div className="print-flow-steps">{steps.map((step,index)=><div key={step} className={index===stepIndex?'current':index<stepIndex?'done':''}><span>{index<stepIndex?<Check size={12}/>:index+1}</span><small>{step}</small></div>)}</div><div className="workspace-dialog-summary"><span><small>Estimate</small><strong>{money(order.estimated_total_paise)}</strong></span><span><small>Final price</small><strong>{money(order.final_total_paise??order.estimated_total_paise)}</strong></span><span><small>Paid</small><strong>{money(order.amount_paid_paise)}</strong></span><span><small>Status</small><strong>{statusLabel[order.status]}</strong></span></div>
 <div className="workspace-review-head"><div><h3>1. Review files and print settings</h3><p className="print-step-hint">Customer preferences and per-page overrides are applied automatically in preview and print.</p></div>{items.length>0&&<button type="button" className="workspace-link" onClick={()=>setShowGlobalBar(v=>!v)}><SlidersHorizontal size={13}/> {showGlobalBar?'Hide global':'Global override'}</button>}</div>
 {showGlobalBar&&items.length>0&&<div className="workspace-global-bar"><div className="workspace-item-settings"><label>Paper<select value={globalOverride.paperSize} onChange={e=>setGlobalOverride(o=>({...o,paperSize:e.target.value as PaperSize}))}>{['A4','A3','A5','Letter'].map(s=><option key={s}>{s}</option>)}</select></label><label>Color<select value={globalOverride.colorMode} onChange={e=>setGlobalOverride(o=>({...o,colorMode:e.target.value as ColorMode}))}><option value="bw">B&amp;W</option><option value="color">Color</option></select></label><label>Sides<select value={globalOverride.sides} onChange={e=>setGlobalOverride(o=>({...o,sides:e.target.value as SidesMode}))}><option value="single">Single</option><option value="double">Double</option></select></label><label>Pages / sheet<select value={globalOverride.pagesPerSheet} onChange={e=>setGlobalOverride(o=>({...o,pagesPerSheet:Number(e.target.value) as PagesPerSheet}))}>{[1,2,4,6].map(n=><option key={n} value={n}>{n}</option>)}</select></label><label>Orientation<select value={globalOverride.orientation} onChange={e=>setGlobalOverride(o=>({...o,orientation:e.target.value as Orientation}))}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label><label>Margins<select value={globalOverride.marginMode} onChange={e=>setGlobalOverride(o=>({...o,marginMode:e.target.value as MarginMode}))}>{Object.entries(MARGIN_LABEL).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><label>Scale<select value={globalOverride.scaleMode} onChange={e=>setGlobalOverride(o=>({...o,scaleMode:e.target.value as ScaleMode}))}><option value="fit">Fit to page</option><option value="actual">Actual 100%</option></select></label><button type="button" className="workspace-button" onClick={applyGlobalToDrafts}>Apply to all files</button></div></div>}
 <div className="workspace-file-list">{items.map((item:any)=>{const printable=item.mime_type==='application/pdf'||item.mime_type?.startsWith('image/');const draft=drafts[item.upload_id]||draftFromItem(item);const chips=summarizePrintConfig(draft,draft.config);return <article className="workspace-order-file" key={item.upload_id}><div className="workspace-file-head"><FileText size={16}/><div><strong>{item.original_filename}</strong><small>{item.page_count||1} pages · {(item.file_size_bytes/1024/1024).toFixed(1)} MB {item.settings_changed?'· settings adjusted':''}</small></div><div className="workspace-file-actions"><button type="button" className="workspace-link" onClick={()=>setExpandedId(expandedId===item.upload_id?null:item.upload_id)}>{expandedId===item.upload_id?'Hide pages':'Pages & layout'}</button><button type="button" className="workspace-link" onClick={()=>{setAutoPrintId(null);setPreviewId(previewId===item.upload_id?null:item.upload_id)}}>{previewId===item.upload_id?'Hide preview':'Preview'}</button>{printable&&<button type="button" className="workspace-button" onClick={()=>{if(previewId===item.upload_id&&readyPrintRef.current){readyPrintRef.current()}else{setPreviewId(item.upload_id);setAutoPrintId(item.upload_id)}}}><Printer size={13}/> Print</button>}</div></div><div className="customer-file-chips">{chips.map(chip=><span key={chip}>{chip}</span>)}</div>{draft.config.notes&&<div className="workspace-file-note">Customer note: {draft.config.notes}</div>}{previewId===item.upload_id&&(printable?<PdfPreview src={`/api/shop-file/${item.upload_id}`} name={item.original_filename} mimeType={item.mime_type} settings={{copies:draft.copies,paperSize:draft.paperSize,orientation:draft.orientation,colorMode:draft.colorMode,sides:draft.sides,pagesPerSheet:draft.pagesPerSheet,config:draft.config}} autoPrint={autoPrintId===item.upload_id} onAutoPrintDone={clearAutoPrint} onRegisterPrint={registerPrint}/>:<div className="pdf-preview"><p>In-page preview is available for PDF and image documents.</p><a href={`/api/shop-file/${item.upload_id}`} target="_blank" rel="noreferrer">Open file</a></div>)}<form className="workspace-item-settings" onSubmit={e=>{e.preventDefault();onItemUpdate(item,draft)}}><label>Copies<input name="copies" type="number" min="1" max="500" value={draft.copies} onChange={e=>patchDraft(item.upload_id,item,{copies:Math.max(1,Math.min(500,Number(e.target.value)||1))})}/></label><label>Paper<select name="paperSize" value={draft.paperSize} onChange={e=>patchDraft(item.upload_id,item,{paperSize:e.target.value as PaperSize})}>{['A4','A3','A5','Letter'].map(size=><option key={size}>{size}</option>)}</select></label><label>Color<select name="colorMode" value={draft.colorMode} onChange={e=>patchDraft(item.upload_id,item,{colorMode:e.target.value as ColorMode})}><option value="bw">B&W</option><option value="color">Color</option></select></label><label>Sides<select name="sides" value={draft.sides} onChange={e=>patchDraft(item.upload_id,item,{sides:e.target.value as SidesMode})}><option value="single">Single</option><option value="double">Double</option></select></label><label>Pages / sheet<select name="pagesPerSheet" value={draft.pagesPerSheet} onChange={e=>patchDraft(item.upload_id,item,{pagesPerSheet:Number(e.target.value) as PagesPerSheet})}>{[1,2,4,6].map(n=><option key={n} value={n}>{n}</option>)}</select></label><label>Orientation<select name="orientation" value={draft.orientation} onChange={e=>patchDraft(item.upload_id,item,{orientation:e.target.value as Orientation})}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label><label>Page range<input name="pageRange" placeholder="All pages" value={draft.config.pageRange} onChange={e=>patchDraft(item.upload_id,item,{config:{...draft.config,pageRange:e.target.value}})}/></label><button className="workspace-button" disabled={busy}>Save settings</button></form>{expandedId===item.upload_id&&<PrintCustomizer pageCount={Number(item.page_count||1)} baseColorMode={draft.colorMode} baseOrientation={draft.orientation} pagesPerSheet={draft.pagesPerSheet} config={draft.config} onChange={nextConfig=>patchDraft(item.upload_id,item,{config:nextConfig})}/>}</article>})}{!items.length&&<div className="workspace-empty">No files are attached to this order.</div>}</div>
 {order.status==='reviewing'&&<><form className="workspace-inline-form" onSubmit={onFinalPrice}><h3>2. Confirm the price</h3><label>Final amount (₹)<input name="amount" type="number" min={Number(order.amount_paid_paise)/100} step="0.01" defaultValue={Number(order.final_total_paise??order.estimated_total_paise)/100} required/></label><label>Reason (optional)<input name="reason" maxLength={240} placeholder="Print setting adjustment"/></label><button className="workspace-button" disabled={busy}>Save amount</button></form></>}
 {order.status==='printed'&&<><form className="workspace-inline-form" onSubmit={onFinalPrice}><h3>4. Confirm final price</h3><label>Final amount (₹)<input name="amount" type="number" min={Number(order.amount_paid_paise)/100} step="0.01" defaultValue={Number(order.final_total_paise??order.estimated_total_paise)/100} required/></label><label>Reason (optional)<input name="reason" maxLength={240} placeholder="Print setting adjustment"/></label><button className="workspace-button" disabled={busy}>Save amount</button></form><form className="workspace-inline-form" onSubmit={onPayment}><h3>Record payment</h3><label>Amount received (₹)<input name="amount" type="number" min="0.01" step="0.01" defaultValue={Math.max(0,Number(order.final_total_paise??order.estimated_total_paise)-Number(order.amount_paid_paise))/100} required/></label><label>Method<select name="method"><option value="cash">Cash</option><option value="upi">UPI</option><option value="other">Other</option></select></label><button className="workspace-button" disabled={busy}>Add payment</button></form></>}
 {order.status==='confirmed'&&<div className="print-step-hint">3. When all files look right, start printing. Use each file’s Print button to open your browser’s print dialog.</div>}{order.status==='printing'&&<div className="print-step-hint">4. Check that every page printed correctly, then mark this job as printed.</div>}{order.status==='printed'&&<div className="print-step-hint">5. After confirming payment and final amount, complete the order.</div>}
 {active&&<button className="workspace-button print-flow-next" disabled={busy} onClick={()=>onStatus(active.status)}>{active.label}<ArrowRight size={15}/></button>}{order.status==='cancelled'&&<div className="workspace-empty">This order was cancelled.</div>}{order.status==='completed'&&<div className="workspace-message">Order complete. Its files follow your shop’s retention schedule.</div>}{message&&<div className="workspace-message">{message}</div>}</section></div>
}
