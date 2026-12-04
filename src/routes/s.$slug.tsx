import { createFileRoute } from '@tanstack/react-router'
import { Check, ChevronDown, ChevronUp, FileText, LoaderCircle, Plus, Printer, SlidersHorizontal, UploadCloud } from 'lucide-react'
import { useEffect, useState, type ChangeEvent } from 'react'
import { estimateOrder, getPublicShop, submitCustomerOrder, uploadCustomerFile } from '../lib/orders.functions'
import {
  clampInt,
  MARGIN_LABEL,
  normalizePrintConfig,
  summarizePrintConfig,
  type ColorMode,
  type MarginMode,
  type NormalizedPrintConfig,
  type Orientation,
  type PagesPerSheet,
  type PaperSize,
  type ScaleMode,
  type SidesMode,
} from '../lib/print-config'
import { PrintCustomizer } from '../components/print-customizer'

export const Route = createFileRoute('/s/$slug')({
  beforeLoad: async ({ params }) => getPublicShop({ data: { slug: params.slug } }),
  head: ({ match }) => ({ meta: [{ title: `${match.context.shop.name} · Upload & Print — Printbase` }] }),
  component: CustomerShop,
})

type Line = {
  uploadId: string
  name: string
  size: number
  pageCount: number
  copies: number
  paperSize: PaperSize
  orientation: Orientation
  colorMode: ColorMode
  sides: SidesMode
  pagesPerSheet: PagesPerSheet
  config: NormalizedPrintConfig
  expanded: boolean
}

function CustomerShop() {
  const { slug } = Route.useParams()
  const context = Route.useRouteContext()
  const prices = context.prices as Array<{ paper_size: string; color_mode: string; sides: string; price_per_side_paise: number }>
  const paperSizes = [...new Set(prices.map(price => price.paper_size))]

  const defaultPaper = (paperSizes.includes(context.shop.defaultPaperSize) ? context.shop.defaultPaperSize : prices[0]?.paper_size || 'A4') as PaperSize
  const hasExactDefault = prices.some(
    price => price.paper_size === defaultPaper && price.color_mode === context.shop.defaultColorMode && price.sides === context.shop.defaultSides,
  )
  const defaultColor = (hasExactDefault ? context.shop.defaultColorMode : prices[0]?.color_mode || 'bw') as ColorMode
  const defaultSides = (hasExactDefault ? context.shop.defaultSides : prices[0]?.sides || 'single') as SidesMode

  const [guestToken, setGuestToken] = useState('')
  const [idempotencyKey, setIdempotencyKey] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [total, setTotal] = useState<number | null>(null)
  const [orderNo, setOrderNo] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [showGlobal, setShowGlobal] = useState(false)
  const [globalAppliedNote, setGlobalAppliedNote] = useState('')

  const [globalDraft, setGlobalDraft] = useState({
    copies: 1,
    paperSize: defaultPaper,
    orientation: (context.shop.defaultOrientation as Orientation) || 'portrait',
    colorMode: defaultColor,
    sides: defaultSides,
    pagesPerSheet: (context.shop.defaultPagesPerSheet as PagesPerSheet) || 1,
    marginMode: 'default' as MarginMode,
    scaleMode: 'fit' as ScaleMode,
    scalePercent: 100,
    brightness: 100,
    contrast: 100,
    sheetBorder: false,
    notes: '',
  })

  useEffect(() => {
    setGuestToken(Array.from(crypto.getRandomValues(new Uint8Array(32)), x => x.toString(16).padStart(2, '0')).join(''))
    setIdempotencyKey(crypto.randomUUID())
  }, [])

  useEffect(() => {
    document.title = orderNo
      ? `Order ${orderNo} · ${context.shop.name} — Printbase`
      : `${context.shop.name} · Upload & Print — Printbase`
  }, [orderNo, context.shop.name])

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    setError('')
    if (!files.length) return
    if (lines.length + files.length > 20) {
      setError('An order can include up to 20 files.')
      return
    }
    setBusy(true)
    try {
      for (const file of files) {
        const form = new FormData()
        form.set('slug', slug)
        form.set('guestToken', guestToken)
        form.set('file', file)
        const result = await uploadCustomerFile({ data: form })
        setTotal(null)
        setLines(old => [
          ...old,
          {
            uploadId: result.id,
            name: result.name,
            size: result.size,
            pageCount: result.pageCount,
            copies: globalDraft.copies,
            paperSize: globalDraft.paperSize,
            orientation: globalDraft.orientation,
            colorMode: globalDraft.colorMode,
            sides: globalDraft.sides,
            pagesPerSheet: globalDraft.pagesPerSheet,
            config: normalizePrintConfig({
              marginMode: globalDraft.marginMode,
              scaleMode: globalDraft.scaleMode,
              scalePercent: globalDraft.scalePercent,
              brightness: globalDraft.brightness,
              contrast: globalDraft.contrast,
              sheetBorder: globalDraft.sheetBorder,
              notes: globalDraft.notes,
            }),
            expanded: false,
          },
        ])
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload your files.')
    } finally {
      setBusy(false)
    }
  }

  function resolveCompatibleRule(nextPaper: PaperSize, nextColor: ColorMode, nextSides: SidesMode) {
    if (prices.some(p => p.paper_size === nextPaper && p.color_mode === nextColor && p.sides === nextSides)) {
      return { paperSize: nextPaper, colorMode: nextColor, sides: nextSides }
    }
    const samePaper = prices.find(p => p.paper_size === nextPaper && p.color_mode === nextColor)
      || prices.find(p => p.paper_size === nextPaper && p.sides === nextSides)
      || prices.find(p => p.paper_size === nextPaper)
      || prices[0]
    return {
      paperSize: (samePaper?.paper_size || nextPaper) as PaperSize,
      colorMode: (samePaper?.color_mode || nextColor) as ColorMode,
      sides: (samePaper?.sides || nextSides) as SidesMode,
    }
  }

  function changeLine(index: number, key: 'copies' | 'paperSize' | 'orientation' | 'colorMode' | 'sides' | 'pagesPerSheet', value: string) {
    setTotal(null)
    setLines(old =>
      old.map((line, i) => {
        if (i !== index) return line
        if (key === 'copies') return { ...line, copies: clampInt(Number(value) || 1, 1, 100) }
        if (key === 'pagesPerSheet') return { ...line, pagesPerSheet: Number(value) as PagesPerSheet }
        if (key === 'orientation') return { ...line, orientation: value as Orientation }
        const nextPaper = key === 'paperSize' ? (value as PaperSize) : line.paperSize
        const nextColor = key === 'colorMode' ? (value as ColorMode) : line.colorMode
        const nextSides = key === 'sides' ? (value as SidesMode) : line.sides
        const resolved = resolveCompatibleRule(nextPaper, nextColor, nextSides)
        return { ...line, ...resolved }
      }),
    )
  }

  function changeLineConfig(index: number, nextConfig: NormalizedPrintConfig) {
    setTotal(null)
    setLines(old => old.map((line, i) => (i === index ? { ...line, config: nextConfig } : line)))
  }

  function applyGlobalToAll() {
    const resolved = resolveCompatibleRule(globalDraft.paperSize, globalDraft.colorMode, globalDraft.sides)
    setTotal(null)
    setLines(old =>
      old.map(line => ({
        ...line,
        copies: globalDraft.copies,
        paperSize: resolved.paperSize,
        colorMode: resolved.colorMode,
        sides: resolved.sides,
        orientation: globalDraft.orientation,
        pagesPerSheet: globalDraft.pagesPerSheet,
        config: {
          ...line.config,
          marginMode: globalDraft.marginMode,
          scaleMode: globalDraft.scaleMode,
          scalePercent: globalDraft.scalePercent,
          brightness: globalDraft.brightness,
          contrast: globalDraft.contrast,
          sheetBorder: globalDraft.sheetBorder,
          notes: globalDraft.notes,
        },
      })),
    )
    setGlobalAppliedNote(`Applied to all ${lines.length} file${lines.length === 1 ? '' : 's'}.`)
    window.setTimeout(() => setGlobalAppliedNote(''), 2500)
  }

  function serializeItems() {
    return lines.map(({ uploadId, copies, paperSize, orientation, colorMode, sides, pagesPerSheet, config }) => ({
      uploadId,
      copies,
      paperSize,
      orientation,
      colorMode,
      sides,
      pagesPerSheet,
      pageRange: config.pageRange,
      printConfig: config,
    }))
  }

  async function getEstimate() {
    if (!lines.length) return
    setBusy(true)
    setError('')
    try {
      const result = await estimateOrder({ data: { slug, guestToken, items: serializeItems() } })
      setTotal(result.totalPaise)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not calculate the estimate.')
    } finally {
      setBusy(false)
    }
  }

  async function submit() {
    if (!lines.length || !guestToken || !idempotencyKey) return
    setBusy(true)
    setError('')
    try {
      const result = await submitCustomerOrder({
        data: {
          slug,
          guestToken,
          idempotencyKey,
          customerName: customerName.trim() || undefined,
          customerPhone: customerPhone.trim() || undefined,
          items: serializeItems(),
        },
      })
      setOrderNo(result.orderNumber)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit your order.')
    } finally {
      setBusy(false)
    }
  }

  if (orderNo) {
    return (
      <main className="customer-page">
        <header className="customer-brand"><span className="brand-mark"><Printer size={18} /></span><b>printbase</b></header>
        <section className="customer-confirm">
          <div className="confirm-check"><Check size={25} /></div>
          <div className="panel-kicker">ORDER RECEIVED</div>
          <h1>You’re all set.</h1>
          <p>Your print request has been sent to <strong>{context.shop.name}</strong>. Show this number at the counter.</p>
          <div className="order-number">{orderNo}</div>
          <div className="customer-confirm-lines">
            {lines.map(line => (
              <div key={line.uploadId}>
                <span>{line.name}</span>
                <small>{summarizePrintConfig(line, line.config).join(' · ')}</small>
                {line.config.notes && <small>Note: {line.config.notes}</small>}
              </div>
            ))}
          </div>
          <strong className="customer-confirm-total">Estimated total · ₹{((total || 0) / 100).toFixed(2)}</strong>
          <small>No account needed. Pay the shopkeeper directly when you collect your prints.</small>
        </section>
      </main>
    )
  }

  return (
    <main className="customer-page">
      <header className="customer-brand"><span className="brand-mark"><Printer size={18} /></span><b>printbase</b></header>
      <section className="customer-card">
        <div className="customer-shop-kicker"><span className="live-pip" /> PRINT AT</div>
        <h1>{context.shop.name}</h1>
        <p className="customer-intro">Upload your files, customize global or per-page print preferences, and review the estimate.</p>
        <div className="customer-steps">
          <span className="step-active"><i>1</i>Upload</span><b />
          <span className={lines.length ? 'step-active' : ''}><i>2</i>Customize</span><b />
          <span><i>3</i>Submit</span>
        </div>

        <label className="customer-upload">
          <input type="file" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" multiple onChange={upload} disabled={busy || !guestToken || prices.length === 0} />
          <span className="upload-icon"><UploadCloud size={21} /></span>
          <strong>{busy ? 'Uploading your files…' : 'Tap to upload files'}</strong>
          <small>PDF, JPG or PNG · up to 25 MB each · 20 files per order</small>
        </label>

        {lines.length > 0 && (
          <section className="customer-global-panel">
            <div className="customer-global-head">
              <div>
                <strong><SlidersHorizontal size={13} /> Global print customization</strong>
                <small>Set defaults for all files or apply settings across your entire order at once.</small>
              </div>
              <button type="button" className="customer-toggle-btn" onClick={() => setShowGlobal(v => !v)}>
                {showGlobal ? <><ChevronUp size={14} /> Hide global</> : <><ChevronDown size={14} /> Customize all files</>}
              </button>
            </div>
            {showGlobal && (
              <div className="customer-global-body">
                <div className="customer-options">
                  <label>
                    Color
                    <select value={globalDraft.colorMode} onChange={e => setGlobalDraft(old => ({ ...old, colorMode: e.target.value as ColorMode }))}>
                      {[...new Set(prices.map(p => p.color_mode))].map(mode => (
                        <option key={mode} value={mode}>{mode === 'bw' ? 'Black & white' : 'Color'}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Sides
                    <select value={globalDraft.sides} onChange={e => setGlobalDraft(old => ({ ...old, sides: e.target.value as SidesMode }))}>
                      {[...new Set(prices.map(p => p.sides))].map(side => (
                        <option key={side} value={side}>{side === 'single' ? 'Single-sided' : 'Double-sided'}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Paper
                    <select value={globalDraft.paperSize} onChange={e => setGlobalDraft(old => ({ ...old, paperSize: e.target.value as PaperSize }))}>
                      {paperSizes.map(n => <option key={n}>{n}</option>)}
                    </select>
                  </label>
                  <label>
                    Layout
                    <select value={globalDraft.pagesPerSheet} onChange={e => setGlobalDraft(old => ({ ...old, pagesPerSheet: Number(e.target.value) as PagesPerSheet }))}>
                      {[1, 2, 4, 6].map(n => <option key={n} value={n}>{n} / sheet</option>)}
                    </select>
                  </label>
                  <label>
                    Copies
                    <input type="number" min="1" max="100" value={globalDraft.copies} onChange={e => setGlobalDraft(old => ({ ...old, copies: clampInt(Number(e.target.value) || 1, 1, 100) }))} />
                  </label>
                  <label>
                    Direction
                    <select value={globalDraft.orientation} onChange={e => setGlobalDraft(old => ({ ...old, orientation: e.target.value as Orientation }))}>
                      <option value="portrait">Portrait</option>
                      <option value="landscape">Landscape</option>
                    </select>
                  </label>
                  <label>
                    Margins
                    <select value={globalDraft.marginMode} onChange={e => setGlobalDraft(old => ({ ...old, marginMode: e.target.value as MarginMode }))}>
                      {Object.entries(MARGIN_LABEL).map(([val, lbl]) => <option key={val} value={val}>{lbl}</option>)}
                    </select>
                  </label>
                  <label>
                    Scale / fit
                    <select value={globalDraft.scaleMode} onChange={e => setGlobalDraft(old => ({ ...old, scaleMode: e.target.value as ScaleMode }))}>
                      <option value="fit">Fit to page</option>
                      <option value="actual">Actual 100%</option>
                      <option value="custom">Custom ({globalDraft.scalePercent}%)</option>
                    </select>
                  </label>
                  {globalDraft.scaleMode === 'custom' && (
                    <label>
                      Scale %
                      <input type="number" min="50" max="150" step="5" value={globalDraft.scalePercent} onChange={e => setGlobalDraft(old => ({ ...old, scalePercent: clampInt(Number(e.target.value) || 100, 50, 150) }))} />
                    </label>
                  )}
                  <label>
                    Brightness ({globalDraft.brightness}%)
                    <input type="range" min={70} max={130} step={5} value={globalDraft.brightness} onChange={e => setGlobalDraft(old => ({ ...old, brightness: clampInt(Number(e.target.value), 70, 130) }))} />
                  </label>
                  <label>
                    Contrast ({globalDraft.contrast}%)
                    <input type="range" min={70} max={150} step={5} value={globalDraft.contrast} onChange={e => setGlobalDraft(old => ({ ...old, contrast: clampInt(Number(e.target.value), 70, 150) }))} />
                  </label>
                  <label className="customer-global-notes">
                    Global print note
                    <input maxLength={160} value={globalDraft.notes} onChange={e => setGlobalDraft(old => ({ ...old, notes: e.target.value }))} placeholder="Applied to all files" />
                  </label>
                </div>
                <div className="customer-global-footer">
                  {globalAppliedNote ? <span className="customer-global-status">{globalAppliedNote}</span> : <span />}
                  <button type="button" className="button button-primary customer-apply-global" onClick={applyGlobalToAll}>
                    Apply to all {lines.length} file{lines.length === 1 ? '' : 's'}
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {lines.map((line, index) => {
          const allowBwSwitch = prices.some(p => p.paper_size === line.paperSize && p.sides === line.sides && p.color_mode === 'bw')
          const allowColorSwitch = prices.some(p => p.paper_size === line.paperSize && p.sides === line.sides && p.color_mode === 'color')
          const summaryChips = summarizePrintConfig(line, line.config)

          return (
            <article className="customer-file" key={line.uploadId}>
              <div className="customer-file-title">
                <span className="file-stack"><FileText size={15} /></span>
                <div>
                  <strong>{line.name}</strong>
                  <small>{line.pageCount} page{line.pageCount === 1 ? '' : 's'} · {(line.size / 1024 / 1024).toFixed(1)} MB</small>
                </div>
                <button
                  type="button"
                  className="customer-toggle-btn"
                  onClick={() => setLines(old => old.map((item, i) => (i === index ? { ...item, expanded: !item.expanded } : item)))}
                >
                  {line.expanded ? <><ChevronUp size={13} /> Hide page options</> : <><SlidersHorizontal size={12} /> Per-page &amp; layout</>}
                </button>
                <button type="button" className="remove-file" onClick={() => { setLines(old => old.filter((_, i) => i !== index)); setTotal(null) }} aria-label="Remove file">×</button>
              </div>

              <div className="customer-options">
                <label>
                  Color
                  <select value={line.colorMode} onChange={e => changeLine(index, 'colorMode', e.target.value)}>
                    {[...new Set(prices.filter(price => price.paper_size === line.paperSize && price.sides === line.sides).map(price => price.color_mode))].map(mode => (
                      <option key={mode} value={mode}>{mode === 'bw' ? 'Black & white' : 'Color'}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Sides
                  <select value={line.sides} onChange={e => changeLine(index, 'sides', e.target.value)}>
                    {[...new Set(prices.filter(price => price.paper_size === line.paperSize && price.color_mode === line.colorMode).map(price => price.sides))].map(side => (
                      <option key={side} value={side}>{side === 'single' ? 'Single-sided' : 'Double-sided'}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Paper
                  <select value={line.paperSize} onChange={e => changeLine(index, 'paperSize', e.target.value)}>
                    {[...new Set(prices.filter(price => price.color_mode === line.colorMode && price.sides === line.sides).map(price => price.paper_size))].map(n => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Layout
                  <select value={line.pagesPerSheet} onChange={e => changeLine(index, 'pagesPerSheet', e.target.value)}>
                    {[1, 2, 4, 6].map(n => <option key={n} value={n}>{n} / sheet</option>)}
                  </select>
                </label>
                <label>
                  Copies
                  <input type="number" min="1" max="100" value={line.copies} onChange={e => changeLine(index, 'copies', e.target.value)} />
                </label>
                <label>
                  Direction
                  <select value={line.orientation} onChange={e => changeLine(index, 'orientation', e.target.value)}>
                    <option value="portrait">Portrait</option>
                    <option value="landscape">Landscape</option>
                  </select>
                </label>
              </div>

              <div className="customer-file-chips">
                {summaryChips.map(chip => <span key={chip}>{chip}</span>)}
              </div>

              {line.expanded && (
                <PrintCustomizer
                  pageCount={line.pageCount}
                  baseColorMode={line.colorMode}
                  baseOrientation={line.orientation}
                  pagesPerSheet={line.pagesPerSheet}
                  allowBwSwitch={allowBwSwitch}
                  allowColorSwitch={allowColorSwitch}
                  config={line.config}
                  onChange={nextConfig => changeLineConfig(index, nextConfig)}
                />
              )}
            </article>
          )
        })}

        {lines.length > 0 && <button type="button" className="add-files" onClick={() => document.getElementById('more-files')?.click()}><Plus size={14} /> Add more files</button>}
        <input id="more-files" className="hidden-input" type="file" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" multiple onChange={upload} />

        {lines.length > 0 && (
          <>
            <div className="customer-contact">
              <label>Your name <span>optional</span><input value={customerName} onChange={e => setCustomerName(e.target.value)} placeholder="Name for pickup" /></label>
              <label>Phone <span>optional</span><input value={customerPhone} onChange={e => setCustomerPhone(e.target.value)} placeholder="For order questions" /></label>
            </div>
            <div className="customer-total"><span>Estimated total</span><strong>{total === null ? 'Review price' : `₹${(total / 100).toFixed(2)}`}</strong></div>
            <p className="customer-price-note">The shopkeeper confirms the final settings and amount before printing. Per-page color overrides are priced per page group.</p>
            <button type="button" className="button button-primary customer-submit" onClick={total === null ? getEstimate : submit} disabled={busy}>
              {busy ? <LoaderCircle className="spin" size={15} /> : null}
              {total === null ? 'Review estimate' : 'Confirm and send order'}
            </button>
          </>
        )}

        {error && <div className="login-error customer-error">{error}</div>}
        <footer className="customer-footer"><span>Secure file upload</span><span>·</span><span>Your files are automatically deleted</span></footer>
      </section>
      {prices.length === 0 && <div className="customer-unavailable">This shop is finishing its setup. Please check back shortly.</div>}
    </main>
  )
}
