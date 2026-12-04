import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Download, Printer } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'

const PRESETS = [
  { name: 'Forest', color: '#205f49', background: '#ffffff', textColor: '#1c2821' },
  { name: 'Classic', color: '#111827', background: '#ffffff', textColor: '#111827' },
  { name: 'Cream', color: '#1e5946', background: '#f8f5ec', textColor: '#25352b' },
  { name: 'Emerald', color: '#ffffff', background: '#174f40', textColor: '#ffffff' },
  { name: 'Slate', color: '#1e293b', background: '#f1f5f9', textColor: '#0f172a' },
] as const

function fitFont(ctx: CanvasRenderingContext2D, text: string, weight: number, maxPx: number, minPx: number, family: string, maxWidth: number) {
  let size = maxPx
  while (size > minPx) {
    ctx.font = `${weight} ${size}px ${family}`
    if (ctx.measureText(text).width <= maxWidth) return size
    size -= 0.5
  }
  ctx.font = `${weight} ${minPx}px ${family}`
  return minPx
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r)
  } else {
    ctx.rect(x, y, w, h)
  }
}

export function QrCard({ shopName, slug }: { shopName: string; slug: string }) {
  const [topText, setTopText] = useState('SCAN TO PRINT')
  const [label, setLabel] = useState(shopName)
  const [subtitle, setSubtitle] = useState('Upload files & pay at counter')
  const [color, setColor] = useState('#205f49')
  const [background, setBackground] = useState('#ffffff')
  const [textColor, setTextColor] = useState('#1c2821')
  const [showUrl, setShowUrl] = useState(true)
  const [showBorder, setShowBorder] = useState(true)
  const [copied, setCopied] = useState(false)
  const [origin, setOrigin] = useState('https://printbase.in')
  const svgRef = useRef<SVGSVGElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setLabel(shopName)
  }, [shopName, slug])

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  useEffect(() => {
    const cleanup = () => {
      document.body.classList.remove('print-preview-active')
      previewRef.current?.classList.remove('print-target')
    }
    window.addEventListener('afterprint', cleanup)
    return () => {
      window.removeEventListener('afterprint', cleanup)
      cleanup()
    }
  }, [])

  const url = `${origin}/s/${slug}`
  const displayTop = topText.trim()
  const displayLabel = label.trim() || shopName
  const displaySubtitle = subtitle.trim()

  function downloadPng() {
    const source = svgRef.current
    if (!source) return
    const width = 320
    const qrSize = 216
    const scale = 3
    let cursorY = 24
    const topY = displayTop ? (cursorY += 12) : 0
    if (displayTop) cursorY += 14
    const qrY = cursorY
    cursorY += qrSize
    cursorY += 28
    const labelY = cursorY
    const subtitleY = displaySubtitle ? (cursorY += 20) : 0
    const urlY = showUrl ? (cursorY += 20) : 0
    const height = cursorY + 26

    const qrClone = source.cloneNode(true) as SVGSVGElement
    qrClone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    qrClone.setAttribute('width', String(qrSize * scale))
    qrClone.setAttribute('height', String(qrSize * scale))
    const svgBlob = new Blob([new XMLSerializer().serializeToString(qrClone)], { type: 'image/svg+xml;charset=utf-8' })
    const svgUrl = URL.createObjectURL(svgBlob)
    const img = new Image()

    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = width * scale
      canvas.height = height * scale
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.scale(scale, scale)

        ctx.fillStyle = background
        if (showBorder) {
          drawRoundedRect(ctx, 0, 0, width, height, 16)
          ctx.fill()
          ctx.save()
          ctx.globalAlpha = 0.25
          ctx.strokeStyle = color
          ctx.lineWidth = 1.5
          drawRoundedRect(ctx, 8, 8, width - 16, height - 16, 12)
          ctx.stroke()
          ctx.restore()
        } else {
          ctx.fillRect(0, 0, width, height)
        }

        ctx.drawImage(img, (width - qrSize) / 2, qrY, qrSize, qrSize)

        ctx.textAlign = 'center'
        ctx.fillStyle = textColor

        if (displayTop) {
          ctx.save()
          ctx.globalAlpha = 0.78
          fitFont(ctx, displayTop, 700, 11, 8.5, '"DM Sans", Arial, sans-serif', width - 40)
          ctx.fillText(displayTop, width / 2, topY)
          ctx.restore()
        }

        fitFont(ctx, displayLabel, 700, 18, 12, 'Manrope, Arial, sans-serif', width - 36)
        ctx.fillText(displayLabel, width / 2, labelY)

        if (displaySubtitle) {
          ctx.save()
          ctx.globalAlpha = 0.78
          fitFont(ctx, displaySubtitle, 500, 11, 8.5, '"DM Sans", Arial, sans-serif', width - 36)
          ctx.fillText(displaySubtitle, width / 2, subtitleY)
          ctx.restore()
        }

        if (showUrl) {
          ctx.save()
          ctx.globalAlpha = 0.68
          fitFont(ctx, url, 600, 10, 7.5, '"DM Sans", Arial, sans-serif', width - 36)
          ctx.fillText(url, width / 2, urlY)
          ctx.restore()
        }

        canvas.toBlob(pngBlob => {
          if (!pngBlob) return
          const pngUrl = URL.createObjectURL(pngBlob)
          const link = document.createElement('a')
          link.href = pngUrl
          link.download = `${slug}-qr.png`
          document.body.appendChild(link)
          link.click()
          link.remove()
          window.setTimeout(() => URL.revokeObjectURL(pngUrl), 1000)
        }, 'image/png')
      }
      URL.revokeObjectURL(svgUrl)
    }
    img.onerror = () => URL.revokeObjectURL(svgUrl)
    img.src = svgUrl
  }

  function printQr() {
    document.querySelectorAll('.print-target').forEach(el => el.classList.remove('print-target'))
    previewRef.current?.classList.add('print-target')
    document.body.classList.add('print-preview-active')
    window.print()
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard write may be blocked in non-HTTPS contexts.
    }
  }

  return (
    <div className="qr-card">
      <div
        className={`qr-card-preview${showBorder ? ' framed' : ''}`}
        ref={previewRef}
        style={{ background, borderColor: showBorder ? `${color}40` : undefined }}
      >
        {displayTop && <span className="qr-card-top" style={{ color: textColor }}>{displayTop}</span>}
        <QRCodeSVG ref={svgRef} value={url} size={208} fgColor={color} bgColor={background} level="H" includeMargin style={{ maxWidth: '100%', height: 'auto' }} />
        <strong className="qr-card-caption" style={{ color: textColor }}>{displayLabel}</strong>
        {displaySubtitle && <span className="qr-card-subtitle" style={{ color: textColor }}>{displaySubtitle}</span>}
        {showUrl && <small className="qr-card-preview-url" style={{ color: textColor }}>{url}</small>}
      </div>

      <div className="qr-card-controls">
        <div className="qr-presets">
          <span>Color presets</span>
          <div>
            {PRESETS.map(preset => (
              <button
                key={preset.name}
                type="button"
                className={`qr-preset-chip${color === preset.color && background === preset.background ? ' active' : ''}`}
                onClick={() => {
                  setColor(preset.color)
                  setBackground(preset.background)
                  setTextColor(preset.textColor)
                }}
              >
                <i style={{ background: preset.background, borderColor: preset.color }}><b style={{ background: preset.color }} /></i>
                {preset.name}
              </button>
            ))}
          </div>
        </div>

        <div className="qr-color-row">
          <label>QR color<input type="color" value={color} onChange={e => setColor(e.target.value)} /></label>
          <label>Background<input type="color" value={background} onChange={e => setBackground(e.target.value)} /></label>
          <label>Text color<input type="color" value={textColor} onChange={e => setTextColor(e.target.value)} /></label>
        </div>

        <label>Header text<input maxLength={36} value={topText} onChange={e => setTopText(e.target.value)} placeholder="e.g. SCAN TO PRINT" /></label>
        <label>Shop title<input maxLength={48} value={label} onChange={e => setLabel(e.target.value)} placeholder={shopName} /></label>
        <label>Subtitle / note<input maxLength={64} value={subtitle} onChange={e => setSubtitle(e.target.value)} placeholder="Optional helper text" /></label>

        <div className="qr-toggles">
          <label><input type="checkbox" checked={showUrl} onChange={e => setShowUrl(e.target.checked)} /> Show storefront link</label>
          <label><input type="checkbox" checked={showBorder} onChange={e => setShowBorder(e.target.checked)} /> Show border frame</label>
        </div>

        <div className="qr-card-url-row">
          <span className="qr-card-url">{url}</span>
          <button type="button" className="qr-copy-btn" onClick={() => void copyLink()}>
            {copied ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy link</>}
          </button>
        </div>

        <div className="qr-card-actions">
          <button type="button" className="workspace-button" onClick={downloadPng}><Download size={14} /> Download PNG</button>
          <button type="button" className="workspace-button secondary" onClick={printQr}><Printer size={14} /> Print QR</button>
        </div>
      </div>
    </div>
  )
}
