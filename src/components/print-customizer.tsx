import { useMemo, useState } from 'react'
import { RotateCw, SlidersHorizontal, Sparkles } from 'lucide-react'
import {
  clampInt,
  getActivePages,
  MARGIN_LABEL,
  parsePageRange,
  type ColorMode,
  type MarginMode,
  type NormalizedPrintConfig,
  type Orientation,
  type PageOverride,
  type PagesPerSheet,
  type RotationDeg,
  type ScaleMode,
} from '../lib/print-config'

export function PrintCustomizer({
  pageCount,
  baseColorMode,
  baseOrientation,
  pagesPerSheet,
  allowColorSwitch = true,
  allowBwSwitch = true,
  config,
  onChange,
}: {
  pageCount: number
  baseColorMode: ColorMode
  baseOrientation: Orientation
  pagesPerSheet: PagesPerSheet
  allowColorSwitch?: boolean
  allowBwSwitch?: boolean
  config: NormalizedPrintConfig
  onChange: (next: NormalizedPrintConfig) => void
}) {
  const total = Math.max(1, pageCount)
  const [selectedPage, setSelectedPage] = useState(1)
  const safePage = Math.min(total, Math.max(1, selectedPage))
  const inRangeSet = useMemo(() => new Set(parsePageRange(config.pageRange, total)), [config.pageRange, total])
  const activePages = useMemo(() => getActivePages(total, config), [total, config])
  const currentOverride = config.pageOverrides[String(safePage)] || {}

  function patchConfig(patch: Partial<NormalizedPrintConfig>) {
    onChange({ ...config, ...patch })
  }

  function updatePageOverride(page: number, patch: Partial<PageOverride>) {
    const key = String(page)
    const prev = config.pageOverrides[key] || {}
    const merged: PageOverride = { ...prev, ...patch }
    if (!merged.skip) delete merged.skip
    if (!merged.colorMode) delete merged.colorMode
    if (!merged.orientation) delete merged.orientation
    if (!merged.rotation) delete merged.rotation
    if (!merged.scalePercent || merged.scalePercent === 100) delete merged.scalePercent

    const nextOverrides = { ...config.pageOverrides }
    if (Object.keys(merged).length === 0) {
      delete nextOverrides[key]
    } else {
      nextOverrides[key] = merged
    }
    patchConfig({ pageOverrides: nextOverrides })
  }

  function applyBatch(target: 'odd' | 'even' | 'all', patch: Partial<PageOverride>) {
    const nextOverrides = { ...config.pageOverrides }
    for (let p = 1; p <= total; p++) {
      if (target === 'odd' && p % 2 === 0) continue
      if (target === 'even' && p % 2 !== 0) continue
      const key = String(p)
      const merged: PageOverride = { ...(nextOverrides[key] || {}), ...patch }
      if (!merged.skip) delete merged.skip
      if (!merged.colorMode) delete merged.colorMode
      if (!merged.orientation) delete merged.orientation
      if (!merged.rotation) delete merged.rotation
      if (!merged.scalePercent || merged.scalePercent === 100) delete merged.scalePercent
      if (Object.keys(merged).length === 0) delete nextOverrides[key]
      else nextOverrides[key] = merged
    }
    patchConfig({ pageOverrides: nextOverrides })
  }

  const shownPages = useMemo(() => {
    const cap = Math.min(total, 60)
    const list = Array.from({ length: cap }, (_, i) => i + 1)
    if (safePage > cap) list.push(safePage)
    return list
  }, [total, safePage])

  const overrideCount = Object.keys(config.pageOverrides).length
  const nextRotation = (((currentOverride.rotation || 0) + 90) % 360) as RotationDeg

  return (
    <div className="print-customizer">
      <div className="print-customizer-grid">
        <label>
          Page range <span>{activePages.length}/{total} active</span>
          <input
            value={config.pageRange}
            onChange={e => patchConfig({ pageRange: e.target.value })}
            placeholder="All pages (e.g. 1-3, 5)"
          />
        </label>

        <label>
          Page margins
          <select
            value={config.marginMode}
            onChange={e => patchConfig({ marginMode: e.target.value as MarginMode })}
          >
            {Object.entries(MARGIN_LABEL).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>

        <label>
          Scale / fit
          <select
            value={config.scaleMode}
            onChange={e => patchConfig({ scaleMode: e.target.value as ScaleMode })}
          >
            <option value="fit">Fit to printable area</option>
            <option value="actual">Actual size (100%)</option>
            <option value="custom">Custom scale ({config.scalePercent}%)</option>
          </select>
        </label>

        {config.scaleMode === 'custom' && (
          <label>
            Scale % ({config.scalePercent}%)
            <input
              type="range"
              min={50}
              max={150}
              step={5}
              value={config.scalePercent}
              onChange={e => patchConfig({ scalePercent: clampInt(Number(e.target.value), 50, 150) })}
            />
          </label>
        )}

        <label>
          Brightness ({config.brightness}%)
          <input
            type="range"
            min={70}
            max={130}
            step={5}
            value={config.brightness}
            onChange={e => patchConfig({ brightness: clampInt(Number(e.target.value), 70, 130) })}
          />
        </label>

        <label>
          Contrast ({config.contrast}%)
          <input
            type="range"
            min={70}
            max={150}
            step={5}
            value={config.contrast}
            onChange={e => patchConfig({ contrast: clampInt(Number(e.target.value), 70, 150) })}
          />
        </label>

        <label className="print-customizer-notes">
          Print notes
          <input
            maxLength={160}
            value={config.notes}
            onChange={e => patchConfig({ notes: e.target.value })}
            placeholder="e.g. Staple top-left, glossy cover"
          />
        </label>
      </div>

      {pagesPerSheet > 1 && (
        <label className="print-customizer-check">
          <input
            type="checkbox"
            checked={config.sheetBorder}
            onChange={e => patchConfig({ sheetBorder: e.target.checked })}
          />
          Draw subtle borders around each page on {pagesPerSheet}-up sheets
        </label>
      )}

      <div className="per-page-box">
        <div className="per-page-head">
          <div>
            <strong><SlidersHorizontal size={12} /> Per-page customization</strong>
            <small>
              {overrideCount > 0
                ? `${overrideCount} page override${overrideCount === 1 ? '' : 's'} active`
                : 'Customize color, orientation, rotation, scale, or skip individual pages'}
            </small>
          </div>
          <div className="per-page-batch">
            {total > 1 && (
              <>
                <button type="button" onClick={() => applyBatch('odd', { colorMode: baseColorMode === 'bw' ? 'color' : 'bw' })} disabled={baseColorMode === 'bw' ? !allowColorSwitch : !allowBwSwitch}>
                  Flip odd pages
                </button>
                <button type="button" onClick={() => applyBatch('even', { colorMode: baseColorMode === 'bw' ? 'color' : 'bw' })} disabled={baseColorMode === 'bw' ? !allowColorSwitch : !allowBwSwitch}>
                  Flip even pages
                </button>
              </>
            )}
            {overrideCount > 0 && (
              <button type="button" onClick={() => patchConfig({ pageOverrides: {} })}>Reset all pages</button>
            )}
          </div>
        </div>

        <div className="per-page-chips">
          {shownPages.map(pageNum => {
            const ov = config.pageOverrides[String(pageNum)]
            const outOfRange = !inRangeSet.has(pageNum)
            const hasOv = Boolean(ov && Object.keys(ov).length > 0)
            return (
              <button
                key={pageNum}
                type="button"
                className={`page-chip${safePage === pageNum ? ' selected' : ''}${hasOv ? ' customized' : ''}${ov?.skip || outOfRange ? ' skipped' : ''}`}
                onClick={() => setSelectedPage(pageNum)}
              >
                <span>P{pageNum}</span>
                {ov?.skip && <small>Skip</small>}
                {!ov?.skip && ov?.colorMode && <small>{ov.colorMode === 'color' ? 'Clr' : 'B&W'}</small>}
                {!ov?.skip && ov?.rotation ? <small>{ov.rotation}°</small> : null}
                {!ov?.skip && ov?.orientation && <small>{ov.orientation === 'landscape' ? 'Land' : 'Port'}</small>}
              </button>
            )
          })}
          {total > 60 && (
            <label className="page-jump">
              Go to page
              <input
                type="number"
                min={1}
                max={total}
                value={safePage}
                onChange={e => setSelectedPage(clampInt(Number(e.target.value) || 1, 1, total))}
              />
            </label>
          )}
        </div>

        <div className="per-page-editor">
          <div className="per-page-editor-title">
            <Sparkles size={12} /> Page {safePage} of {total}
            {!inRangeSet.has(safePage) && <em>(outside page range)</em>}
          </div>
          <div className="per-page-controls">
            <label>
              Status
              <select
                value={currentOverride.skip ? 'skip' : 'print'}
                onChange={e => updatePageOverride(safePage, { skip: e.target.value === 'skip' ? true : undefined })}
              >
                <option value="print">Print page</option>
                <option value="skip">Skip / exclude</option>
              </select>
            </label>

            <label>
              Color
              <select
                value={currentOverride.colorMode || ''}
                onChange={e => updatePageOverride(safePage, { colorMode: (e.target.value || undefined) as ColorMode | undefined })}
              >
                <option value="">Default ({baseColorMode === 'color' ? 'Color' : 'B&W'})</option>
                {allowBwSwitch && <option value="bw">Black &amp; white</option>}
                {allowColorSwitch && <option value="color">Color</option>}
              </select>
            </label>

            <label>
              Orientation
              <select
                value={currentOverride.orientation || ''}
                onChange={e => updatePageOverride(safePage, { orientation: (e.target.value || undefined) as Orientation | undefined })}
              >
                <option value="">Default ({baseOrientation})</option>
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </label>

            <label>
              Scale ({currentOverride.scalePercent || 100}%)
              <input
                type="number"
                min={50}
                max={150}
                step={5}
                value={currentOverride.scalePercent ?? 100}
                onChange={e => {
                  const val = clampInt(Number(e.target.value) || 100, 50, 150)
                  updatePageOverride(safePage, { scalePercent: val === 100 ? undefined : val })
                }}
              />
            </label>

            <button
              type="button"
              className="per-page-rotate"
              onClick={() => updatePageOverride(safePage, { rotation: nextRotation })}
            >
              <RotateCw size={12} /> Rotate ({currentOverride.rotation || 0}°)
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
