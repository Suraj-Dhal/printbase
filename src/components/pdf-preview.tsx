import { useEffect, useMemo, useRef, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import {
  getActivePages,
  MARGIN_MM,
  normalizePrintConfig,
  PAPER_CSS_SIZE,
  summarizePrintConfig,
  type ColorMode,
  type Orientation,
  type PagesPerSheet,
  type PaperSize,
  type PrintConfig,
  type SidesMode,
} from '../lib/print-config'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export interface PreviewPrintSettings {
  copies: number
  paperSize: PaperSize
  orientation: Orientation
  colorMode: ColorMode
  sides: SidesMode
  pagesPerSheet: PagesPerSheet
  config?: PrintConfig
}

const DEFAULT_SETTINGS: PreviewPrintSettings = {
  copies: 1,
  paperSize: 'A4',
  orientation: 'portrait',
  colorMode: 'bw',
  sides: 'single',
  pagesPerSheet: 1,
}

const PAGE_STYLE_ID = 'printbase-dynamic-page-style'

export function PdfPreview({
  src,
  name,
  mimeType = 'application/pdf',
  settings = DEFAULT_SETTINGS,
  autoPrint = false,
  onAutoPrintDone,
  onRegisterPrint,
}: {
  src: string
  name: string
  mimeType?: string
  settings?: PreviewPrintSettings
  autoPrint?: boolean
  onAutoPrintDone?: () => void
  onRegisterPrint?: (fn: (() => void) | null) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const docRef = useRef<pdfjs.PDFDocumentProxy | null>(null)
  const taskRef = useRef<pdfjs.PDFDocumentLoadingTask | null>(null)
  const [docReadyVersion, setDocReadyVersion] = useState(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const isPdf = mimeType === 'application/pdf'

  const normalizedConfig = useMemo(
    () => normalizePrintConfig(settings.config),
    [settings.config],
  )
  const summaryChips = useMemo(
    () => summarizePrintConfig(settings, normalizedConfig),
    [settings, normalizedConfig],
  )

  function clearPageStyle() {
    document.getElementById(PAGE_STYLE_ID)?.remove()
  }

  useEffect(() => {
    const cleanup = () => {
      document.body.classList.remove('print-preview-active')
      sectionRef.current?.classList.remove('print-target')
      clearPageStyle()
    }
    window.addEventListener('afterprint', cleanup)
    return () => {
      window.removeEventListener('afterprint', cleanup)
      cleanup()
    }
  }, [])

  // Load PDF document once per src
  useEffect(() => {
    if (!isPdf) {
      docRef.current = null
      setLoading(true)
      setError('')
      host.current?.replaceChildren()
      return
    }
    let cancelled = false
    let task: pdfjs.PDFDocumentLoadingTask | undefined
    const loadDoc = async () => {
      setLoading(true)
      setError('')
      host.current?.replaceChildren()
      try {
        task = pdfjs.getDocument({ url: src, withCredentials: true })
        taskRef.current = task
        const doc = await task.promise
        if (cancelled) {
          void task.destroy()
          return
        }
        if (doc.numPages > 100) {
          void task.destroy()
          throw new Error('This document has over 100 pages. Use the file link to open and print it in your browser.')
        }
        docRef.current = doc
        setDocReadyVersion(v => v + 1)
      } catch (err) {
        if (!cancelled) {
          docRef.current = null
          setError(err instanceof Error ? err.message : 'Could not preview this PDF.')
          setLoading(false)
        }
      }
    }
    void loadDoc()
    return () => {
      cancelled = true
      docRef.current = null
      taskRef.current = null
      void task?.destroy()
    }
  }, [src, isPdf])

  // Render pages into configured sheets whenever doc or settings change
  useEffect(() => {
    const doc = docRef.current
    if (!isPdf || !doc) return
    let cancelled = false

    const renderSheets = async () => {
      setLoading(true)
      setError('')
      const container = host.current
      if (!container) return
      container.replaceChildren()

      try {
        const activePages = getActivePages(doc.numPages, normalizedConfig)
        if (activePages.length === 0) {
          setError('No pages selected. Adjust the page range or unskip at least one page.')
          return
        }

        const nUp = settings.pagesPerSheet || 1
        const sheets: number[][] = []
        for (let i = 0; i < activePages.length; i += nUp) {
          sheets.push(activePages.slice(i, i + nUp))
        }

        for (const sheetPages of sheets) {
          if (cancelled) return
          const firstOverride = normalizedConfig.pageOverrides[String(sheetPages[0])]
          const sheetOrientation: Orientation =
            nUp === 1 && firstOverride?.orientation ? firstOverride.orientation : settings.orientation

          const sheetEl = document.createElement('div')
          sheetEl.className = `print-sheet nup-${nUp}${normalizedConfig.sheetBorder && nUp > 1 ? ' bordered' : ''}`
          sheetEl.setAttribute('data-orientation', sheetOrientation)
          sheetEl.setAttribute('data-paper', settings.paperSize)
          sheetEl.style.padding = MARGIN_MM[normalizedConfig.marginMode]

          for (const pageNum of sheetPages) {
            if (cancelled) return
            const override = normalizedConfig.pageOverrides[String(pageNum)] || {}
            const page = await doc.getPage(pageNum)
            if (cancelled) return

            const extraRotate = override.rotation || 0
            const baseViewport = page.getViewport({ scale: 1, rotation: (page.rotate + extraRotate) % 360 })
            const targetWidth = nUp === 1 ? 760 : nUp === 2 ? 440 : 340
            const viewport = page.getViewport({
              scale: Math.min(1.5, targetWidth / baseViewport.width),
              rotation: (page.rotate + extraRotate) % 360,
            })

            const cell = document.createElement('div')
            cell.className = 'print-cell'

            const canvas = document.createElement('canvas')
            const context = canvas.getContext('2d')
            if (!context) continue
            canvas.width = Math.ceil(viewport.width)
            canvas.height = Math.ceil(viewport.height)
            canvas.className = 'pdf-preview-page'
            canvas.setAttribute('aria-label', `Page ${pageNum}`)

            const effectiveColor: ColorMode = override.colorMode || settings.colorMode
            const filters: string[] = []
            if (effectiveColor === 'bw') filters.push('grayscale(1)')
            if (normalizedConfig.brightness !== 100) filters.push(`brightness(${normalizedConfig.brightness}%)`)
            if (normalizedConfig.contrast !== 100) filters.push(`contrast(${normalizedConfig.contrast}%)`)
            if (filters.length > 0) canvas.style.filter = filters.join(' ')

            const baseScale = normalizedConfig.scaleMode === 'custom' ? normalizedConfig.scalePercent : 100
            const pageScale = override.scalePercent ?? baseScale
            if (normalizedConfig.scaleMode === 'actual' && !override.scalePercent) {
              canvas.style.width = 'auto'
              canvas.style.maxWidth = 'none'
            } else if (pageScale !== 100) {
              canvas.style.width = `${pageScale}%`
              canvas.style.maxWidth = `${pageScale}%`
            }

            cell.appendChild(canvas)
            sheetEl.appendChild(cell)
            await page.render({ canvas, canvasContext: context, viewport }).promise
          }
          container.appendChild(sheetEl)
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not render PDF preview.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void renderSheets()
    return () => {
      cancelled = true
    }
  }, [docReadyVersion, isPdf, settings.paperSize, settings.orientation, settings.colorMode, settings.pagesPerSheet, normalizedConfig])

  const imagePage1Active = useMemo(() => {
    if (isPdf) return true
    return getActivePages(1, normalizedConfig).includes(1)
  }, [isPdf, normalizedConfig])

  const imageOverride = normalizedConfig.pageOverrides['1'] || {}
  const imageOrientation: Orientation = imageOverride.orientation || settings.orientation
  const imageColor: ColorMode = imageOverride.colorMode || settings.colorMode
  const imageRotation = imageOverride.rotation || 0
  const imageScale = imageOverride.scalePercent ?? (normalizedConfig.scaleMode === 'custom' ? normalizedConfig.scalePercent : 100)
  const imageFilter = [
    imageColor === 'bw' ? 'grayscale(1)' : '',
    normalizedConfig.brightness !== 100 ? `brightness(${normalizedConfig.brightness}%)` : '',
    normalizedConfig.contrast !== 100 ? `contrast(${normalizedConfig.contrast}%)` : '',
  ].filter(Boolean).join(' ')

  function injectDynamicPageCss() {
    clearPageStyle()
    const paperCss = PAPER_CSS_SIZE[settings.paperSize] || 'A4'
    const marginCss = MARGIN_MM[normalizedConfig.marginMode] || '10mm'
    const styleEl = document.createElement('style')
    styleEl.id = PAGE_STYLE_ID
    styleEl.textContent = `@media print {
      @page { size: ${paperCss} ${settings.orientation}; margin: ${marginCss}; }
      @page pb-portrait { size: ${paperCss} portrait; margin: ${marginCss}; }
      @page pb-landscape { size: ${paperCss} landscape; margin: ${marginCss}; }
      body.print-preview-active .print-sheet[data-orientation="portrait"] { page: pb-portrait; padding: 0 !important; }
      body.print-preview-active .print-sheet[data-orientation="landscape"] { page: pb-landscape; padding: 0 !important; }
    }`
    document.head.appendChild(styleEl)
  }

  function print() {
    if (loading || error || (!isPdf && !imagePage1Active)) return
    document.querySelectorAll('.print-target').forEach(el => el.classList.remove('print-target'))
    injectDynamicPageCss()
    sectionRef.current?.classList.add('print-target')
    document.body.classList.add('print-preview-active')
    window.print()
  }

  useEffect(() => {
    if (!onRegisterPrint) return
    onRegisterPrint(!loading && !error && (isPdf || imagePage1Active) ? print : null)
    return () => onRegisterPrint(null)
  }, [loading, error, isPdf, imagePage1Active, settings, normalizedConfig, onRegisterPrint])

  useEffect(() => {
    if (autoPrint && !loading && !error && (isPdf || imagePage1Active)) {
      onAutoPrintDone?.()
      print()
    }
  }, [autoPrint, loading, error, isPdf, imagePage1Active])

  return (
    <section className="pdf-preview" ref={sectionRef}>
      <header>
        <div>
          <strong>{name}</strong>
          <small>{loading ? 'Preparing preview…' : error ? 'Preview unavailable' : summaryChips.join(' · ')}</small>
        </div>
        <div>
          <a href={src} target="_blank" rel="noreferrer">Open file</a>
          <button
            type="button"
            className="workspace-button"
            onClick={print}
            disabled={loading || !!error || (!isPdf && !imagePage1Active)}
          >
            Print ({settings.copies}×)
          </button>
        </div>
      </header>

      {normalizedConfig.notes && (
        <div className="pdf-preview-note">Customer note: {normalizedConfig.notes}</div>
      )}

      {error ? (
        <div className="workspace-empty">{error}</div>
      ) : isPdf ? (
        <div className="pdf-preview-pages" ref={host} />
      ) : !imagePage1Active ? (
        <div className="workspace-empty">Page 1 is excluded by the current page selection.</div>
      ) : (
        <div className="pdf-preview-pages">
          <div
            className="print-sheet nup-1"
            data-orientation={imageOrientation}
            data-paper={settings.paperSize}
            style={{ padding: MARGIN_MM[normalizedConfig.marginMode] }}
          >
            <div className="print-cell">
              <img
                src={src}
                alt={name}
                className="pdf-preview-page"
                style={{
                  filter: imageFilter || undefined,
                  transform: imageRotation ? `rotate(${imageRotation}deg)` : undefined,
                  width: normalizedConfig.scaleMode === 'actual' && !imageOverride.scalePercent
                    ? 'auto'
                    : imageScale !== 100
                      ? `${imageScale}%`
                      : undefined,
                  maxWidth: normalizedConfig.scaleMode === 'actual' && !imageOverride.scalePercent
                    ? 'none'
                    : imageScale !== 100
                      ? `${imageScale}%`
                      : undefined,
                }}
                onLoad={() => setLoading(false)}
                onError={() => {
                  setLoading(false)
                  setError('Could not load this image.')
                }}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
