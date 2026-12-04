export type PaperSize = 'A4' | 'A3' | 'A5' | 'Letter'
export type Orientation = 'portrait' | 'landscape'
export type ColorMode = 'bw' | 'color'
export type SidesMode = 'single' | 'double'
export type PagesPerSheet = 1 | 2 | 4 | 6
export type MarginMode = 'default' | 'narrow' | 'none' | 'wide'
export type ScaleMode = 'fit' | 'actual' | 'custom'
export type RotationDeg = 0 | 90 | 180 | 270

export interface PageOverride {
  skip?: boolean
  colorMode?: ColorMode
  orientation?: Orientation
  rotation?: RotationDeg
  scalePercent?: number
}

export interface PrintConfig {
  pageRange?: string
  marginMode?: MarginMode
  scaleMode?: ScaleMode
  scalePercent?: number
  brightness?: number
  contrast?: number
  sheetBorder?: boolean
  notes?: string
  pageOverrides?: Record<string, PageOverride>
}

export interface NormalizedPrintConfig {
  pageRange: string
  marginMode: MarginMode
  scaleMode: ScaleMode
  scalePercent: number
  brightness: number
  contrast: number
  sheetBorder: boolean
  notes: string
  pageOverrides: Record<string, PageOverride>
}

export const MARGIN_MM: Record<MarginMode, string> = {
  none: '0mm',
  narrow: '5mm',
  default: '10mm',
  wide: '18mm',
}

export const MARGIN_LABEL: Record<MarginMode, string> = {
  none: 'None (0mm)',
  narrow: 'Narrow (5mm)',
  default: 'Standard (10mm)',
  wide: 'Wide (18mm)',
}

export const PAPER_CSS_SIZE: Record<PaperSize, string> = {
  A4: 'A4',
  A3: 'A3',
  A5: 'A5',
  Letter: 'letter',
}

export function normalizePrintConfig(raw?: PrintConfig | string | null, fallbackPageRange?: string | null): NormalizedPrintConfig {
  let parsed: PrintConfig = {}
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const value = JSON.parse(raw)
      if (value && typeof value === 'object') parsed = value as PrintConfig
    } catch {
      parsed = {}
    }
  } else if (raw && typeof raw === 'object') {
    parsed = raw
  }

  const marginMode: MarginMode =
    parsed.marginMode === 'narrow' || parsed.marginMode === 'none' || parsed.marginMode === 'wide'
      ? parsed.marginMode
      : 'default'
  const scaleMode: ScaleMode =
    parsed.scaleMode === 'actual' || parsed.scaleMode === 'custom'
      ? parsed.scaleMode
      : 'fit'
  const scalePercent = clampInt(parsed.scalePercent ?? 100, 50, 150)
  const brightness = clampInt(parsed.brightness ?? 100, 70, 130)
  const contrast = clampInt(parsed.contrast ?? 100, 70, 150)

  const pageOverrides: Record<string, PageOverride> = {}
  if (parsed.pageOverrides && typeof parsed.pageOverrides === 'object') {
    for (const [key, value] of Object.entries(parsed.pageOverrides)) {
      if (!/^[1-9]\d{0,3}$/.test(key) || !value || typeof value !== 'object') continue
      const next: PageOverride = {}
      if (value.skip === true) next.skip = true
      if (value.colorMode === 'bw' || value.colorMode === 'color') next.colorMode = value.colorMode
      if (value.orientation === 'portrait' || value.orientation === 'landscape') next.orientation = value.orientation
      if (value.rotation === 0 || value.rotation === 90 || value.rotation === 180 || value.rotation === 270) {
        if (value.rotation !== 0) next.rotation = value.rotation
      }
      if (typeof value.scalePercent === 'number') {
        const s = clampInt(value.scalePercent, 50, 150)
        if (s !== 100) next.scalePercent = s
      }
      if (Object.keys(next).length > 0) pageOverrides[key] = next
    }
  }

  return {
    pageRange: (parsed.pageRange ?? fallbackPageRange ?? '').trim(),
    marginMode,
    scaleMode,
    scalePercent,
    brightness,
    contrast,
    sheetBorder: Boolean(parsed.sheetBorder),
    notes: (parsed.notes ?? '').trim().slice(0, 160),
    pageOverrides,
  }
}

export function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.max(min, Math.min(max, Math.round(value)))
}

export function parsePageRange(rangeText: string | undefined | null, totalPages: number): number[] {
  const maxPages = Math.max(1, totalPages)
  const raw = (rangeText || '').trim()
  if (!raw) {
    return Array.from({ length: maxPages }, (_, idx) => idx + 1)
  }

  const selected = new Set<number>()
  for (const part of raw.split(',')) {
    const token = part.trim()
    if (!token) continue
    const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/)
    if (rangeMatch) {
      const a = Math.max(1, Math.min(maxPages, Number(rangeMatch[1])))
      const b = Math.max(1, Math.min(maxPages, Number(rangeMatch[2])))
      const start = Math.min(a, b)
      const end = Math.max(a, b)
      for (let p = start; p <= end; p++) selected.add(p)
      continue
    }
    const single = Number(token)
    if (Number.isInteger(single) && single >= 1 && single <= maxPages) {
      selected.add(single)
    }
  }

  return Array.from(selected).sort((a, b) => a - b)
}

export function getActivePages(
  totalPages: number,
  config: Pick<PrintConfig, 'pageRange' | 'pageOverrides'>,
): number[] {
  const inRange = parsePageRange(config.pageRange, totalPages)
  const overrides = config.pageOverrides || {}
  return inRange.filter(page => !overrides[String(page)]?.skip)
}

export function summarizePrintConfig(
  item: {
    copies: number
    paperSize: string
    orientation: string
    colorMode: string
    sides: string
    pagesPerSheet: number
  },
  config: NormalizedPrintConfig,
): string[] {
  const chips: string[] = [
    `${item.copies} cop${item.copies === 1 ? 'y' : 'ies'}`,
    item.paperSize,
    item.orientation === 'landscape' ? 'Landscape' : 'Portrait',
    item.colorMode === 'color' ? 'Color' : 'B&W',
    item.sides === 'double' ? 'Double-sided' : 'Single-sided',
  ]
  if (item.pagesPerSheet > 1) chips.push(`${item.pagesPerSheet}/sheet`)
  if (config.pageRange) chips.push(`Pages ${config.pageRange}`)
  if (config.marginMode !== 'default') chips.push(`${MARGIN_LABEL[config.marginMode]} margins`)
  if (config.scaleMode === 'actual') chips.push('100% actual')
  else if (config.scaleMode === 'custom') chips.push(`${config.scalePercent}% scale`)
  if (config.brightness !== 100 || config.contrast !== 100) {
    chips.push(`Tone ${config.brightness}%/${config.contrast}%`)
  }
  if (config.sheetBorder && item.pagesPerSheet > 1) chips.push('Sheet borders')
  const overrideCount = Object.keys(config.pageOverrides).length
  if (overrideCount > 0) chips.push(`${overrideCount} page override${overrideCount === 1 ? '' : 's'}`)
  return chips
}
