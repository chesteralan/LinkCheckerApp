import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useA11yRun } from '@/hooks/useA11yRun'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { A11ySeverityBadge } from '@/components/A11yIssuesList'
import { deleteA11yReport, listA11ySingleScans, normalizeUrl, runA11ySingleScan } from '@/lib/tauri'
import { singlePageScore, scoreColor } from '@/utils/a11yScore'
import { standardsLabel } from '@/utils/a11yStandards'
import {
  A11Y_ENGINES,
  A11Y_SEVERITIES,
  A11Y_STANDARDS,
  DEFAULTS,
  SINGLE_URL_AUDIT_ID,
  a11yEngineLabel,
} from '@/utils/constants'
import type { A11yAudit, A11yCheckConfig, A11ySingleScanInfo } from '@/types'

const SETTINGS_KEY = 'a11y-single-scan-settings'

interface ScanSettings {
  engine: string
  minSeverity: A11yCheckConfig['minSeverity']
  standards: string[]
  timeoutSecs: number
}

const DEFAULT_SETTINGS: ScanSettings = {
  engine: 'static',
  minSeverity: 'minor',
  standards: [],
  timeoutSecs: DEFAULTS.timeoutSecs,
}

/** Last-used scan settings, so repeat scans for a comparison use the same rules. */
function loadSettings(): ScanSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (!raw) return DEFAULT_SETTINGS
    const saved = JSON.parse(raw) as Partial<ScanSettings>
    return {
      engine: A11Y_ENGINES.some((e) => e.value === saved.engine) ? saved.engine! : DEFAULT_SETTINGS.engine,
      minSeverity: A11Y_SEVERITIES.some((s) => s.value === saved.minSeverity)
        ? saved.minSeverity!
        : DEFAULT_SETTINGS.minSeverity,
      standards: Array.isArray(saved.standards)
        ? saved.standards.filter((s) => A11Y_STANDARDS.some((x) => x.value === s))
        : [],
      timeoutSecs:
        typeof saved.timeoutSecs === 'number' && saved.timeoutSecs >= 1
          ? saved.timeoutSecs
          : DEFAULT_SETTINGS.timeoutSecs,
    }
  } catch {
    return DEFAULT_SETTINGS
  }
}

const SEVERITIES = ['critical', 'serious', 'moderate', 'minor'] as const

const inputClass =
  'w-full px-3 py-2 border border-border rounded-md text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary'

/** Scan one URL without creating an audit, and compare any two single-URL scans. */
export function A11ySingleScanPage() {
  const navigate = useNavigate()
  const run = useA11yRun()
  const fieldId = useId()
  const [url, setUrl] = useState('')
  const [settings, setSettings] = useState<ScanSettings>(loadSettings)
  const [scans, setScans] = useState<A11ySingleScanInfo[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [deleteTarget, setDeleteTarget] = useState<A11ySingleScanInfo | null>(null)

  const refresh = useCallback(
    () =>
      listA11ySingleScans().then((list) => {
        setScans(list)
        setLoadError(null)
        setSelected((sel) => sel.filter((id) => list.some((s) => s.id === id)))
      }),
    [],
  )

  useEffect(() => {
    let active = true
    listA11ySingleScans()
      .then((list) => {
        if (active) setScans(list)
      })
      .catch((e) => {
        if (active) setLoadError(String(e))
      })
    return () => {
      active = false
    }
  }, [])

  // Reload the history when a scan finishes, so the new scan shows up.
  const wasRunning = useRef(run.running)
  useEffect(() => {
    if (wasRunning.current && !run.running) refresh().catch(() => {})
    wasRunning.current = run.running
  }, [run.running, refresh])

  function handleScan() {
    const target = normalizeUrl(url)
    if (!target) return
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
    } catch {
      // Settings are a convenience; scanning works without them.
    }
    const a11yConfig: A11yCheckConfig = {
      minSeverity: settings.minSeverity,
      categories: [],
      standards: settings.standards,
    }
    const config = {
      mode: 'sequential',
      batchSize: 1,
      timeoutSecs: Math.max(1, Math.round(settings.timeoutSecs) || 1),
      headers: {},
      cookies: [],
    }
    const audit: A11yAudit = {
      id: SINGLE_URL_AUDIT_ID,
      name: target,
      targetListId: '',
      engine: settings.engine,
      a11yConfig,
      config,
      createdAt: new Date().toISOString(),
      pinned: false,
    }
    const started = run.start(audit, () =>
      runA11ySingleScan({ url: target, engine: settings.engine, a11yConfig, config }),
    )
    if (started) navigate(`/accessibility/audits/${SINGLE_URL_AUDIT_ID}/run`)
  }

  function toggleSelected(id: string) {
    setSelected((sel) => {
      if (sel.includes(id)) return sel.filter((x) => x !== id)
      // Keep the two most recent picks.
      return [...sel, id].slice(-2)
    })
  }

  async function handleDelete() {
    const target = deleteTarget
    if (!target) return
    setDeleteTarget(null)
    try {
      await deleteA11yReport(target.id)
      await refresh()
    } catch (e) {
      setActionError(`Could not delete the scan of ${target.url}: ${String(e)}`)
    }
  }

  const activeAudit = run.running ? run.audit : null
  const runningSingle = activeAudit?.id === SINGLE_URL_AUDIT_ID
  const [first, second] = selected
  const selectedScans = selected.map((id) => scans.find((s) => s.id === id)).filter(Boolean) as A11ySingleScanInfo[]
  const enginesDiffer =
    selectedScans.length === 2 && (selectedScans[0].engine ?? '') !== (selectedScans[1].engine ?? '')

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate('/accessibility')}
          className="text-sm text-muted-foreground hover:text-foreground"
        >
          ← Accessibility
        </button>
      </div>
      <div>
        <h1 className="text-2xl font-bold">Single URL scans</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Scan one page without creating an audit, then pick any two scans to compare them, for example the same page
          before and after a change, or on staging and production.
        </p>
      </div>

      <form
        className="border border-border rounded-lg p-4 space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          handleScan()
        }}
      >
        <div className="flex gap-2">
          <input
            type="text"
            aria-label="URL to scan"
            placeholder="https://example.com/page"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className={inputClass}
          />
          <button
            type="submit"
            disabled={!url.trim() || run.running}
            className="px-4 py-2 bg-primary text-primary-foreground rounded-md text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50 shrink-0"
          >
            {runningSingle ? 'Scanning...' : 'Scan'}
          </button>
        </div>
        {activeAudit && (
          <p className="text-xs text-muted-foreground" role="status">
            {runningSingle ? `Scanning ${activeAudit.name}. ` : `The audit "${activeAudit.name}" is running. `}
            <button
              type="button"
              onClick={() => navigate(`/accessibility/audits/${activeAudit.id}/run`)}
              className="text-primary hover:underline"
            >
              View progress
            </button>
          </p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor={`${fieldId}-engine`} className="text-sm text-muted-foreground block mb-1">
              Engine
            </label>
            <select
              id={`${fieldId}-engine`}
              value={settings.engine}
              onChange={(e) => setSettings({ ...settings, engine: e.target.value })}
              className={inputClass}
            >
              {A11Y_ENGINES.map((e) => (
                <option key={e.value} value={e.value}>
                  {e.label} ({e.description})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${fieldId}-sev`} className="text-sm text-muted-foreground block mb-1">
              Minimum severity
            </label>
            <select
              id={`${fieldId}-sev`}
              value={settings.minSeverity}
              onChange={(e) =>
                setSettings({ ...settings, minSeverity: e.target.value as A11yCheckConfig['minSeverity'] })
              }
              className={inputClass}
            >
              {A11Y_SEVERITIES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${fieldId}-timeout`} className="text-sm text-muted-foreground block mb-1">
              Timeout (seconds)
            </label>
            <input
              id={`${fieldId}-timeout`}
              type="number"
              min={1}
              max={120}
              value={settings.timeoutSecs}
              onChange={(e) => setSettings({ ...settings, timeoutSecs: Number(e.target.value) })}
              className={inputClass}
            />
          </div>
        </div>
        <fieldset>
          <legend className="text-sm text-muted-foreground mb-1">
            Standards (none selected = all WCAG + best practices)
          </legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {A11Y_STANDARDS.map((std) => (
              <label key={std.value} className="flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={settings.standards.includes(std.value)}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      standards: e.target.checked
                        ? [...settings.standards, std.value]
                        : settings.standards.filter((s) => s !== std.value),
                    })
                  }
                />
                {std.label}
              </label>
            ))}
          </div>
        </fieldset>
      </form>

      {(loadError || actionError) && (
        <div
          role="alert"
          className="border border-destructive/40 bg-destructive/5 rounded-lg p-3 text-sm text-destructive flex items-start justify-between gap-3"
        >
          <span>{loadError ? `Could not load scans: ${loadError}` : actionError}</span>
          {actionError && (
            <button
              type="button"
              onClick={() => setActionError(null)}
              aria-label="Dismiss error"
              className="text-xs hover:underline shrink-0"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h2 className="text-lg font-semibold">Scan history</h2>
          <div className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground">
              {selected.length === 2 ? '2 scans selected' : 'Select two scans to compare'}
            </span>
            <button
              type="button"
              disabled={selected.length !== 2}
              onClick={() => navigate(`/accessibility/reports/diff/${first}/${second}`)}
              className="text-xs px-3 py-1.5 border border-primary text-primary rounded-md hover:bg-primary/10 transition-colors disabled:opacity-50"
            >
              Compare selected
            </button>
          </div>
        </div>
        {enginesDiffer && (
          <p className="text-xs text-yellow-700 dark:text-yellow-400">
            The selected scans used different engines, so many differences will come from the engines rather than the
            pages.
          </p>
        )}
        {scans.length === 0 ? (
          <p className="text-sm text-muted-foreground">No single URL scans yet.</p>
        ) : (
          <ul className="space-y-1.5" aria-label="Scan history">
            {scans.map((s) => {
              const scorable = !s.error && s.pageStatus !== null && s.status !== 'error'
              const score = singlePageScore(s.summary, scorable)
              const checked = selected.includes(s.id)
              const date = new Date(s.startedAt).toLocaleString()
              return (
                <li
                  key={s.id}
                  className={`flex items-center gap-3 border rounded-md px-3 py-2 text-sm ${
                    checked ? 'border-primary bg-primary/5' : 'border-border'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleSelected(s.id)}
                    aria-label={`Select scan of ${s.url} from ${date}`}
                  />
                  <button
                    type="button"
                    onClick={() => navigate(`/accessibility/reports/${s.id}`)}
                    className="min-w-0 flex-1 text-left"
                    title={s.url}
                  >
                    <span className="block truncate font-medium text-primary hover:underline">
                      {s.url || 'Unknown URL'}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {date} · {a11yEngineLabel(s.engine ?? 'static')} · {standardsLabel(s.standards)}
                      {s.minSeverity && s.minSeverity !== 'minor' ? ` · ${s.minSeverity}+` : ''}
                    </span>
                  </button>
                  {s.status === 'running' ? (
                    <span className="text-xs text-muted-foreground">running</span>
                  ) : s.status === 'error' || s.error ? (
                    <span className="text-xs text-destructive truncate max-w-[30%]" title={s.error ?? 'Scan failed'}>
                      {s.error ?? 'Scan failed'}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 shrink-0">
                      {SEVERITIES.filter((sev) => s.summary[sev] > 0).map((sev) => (
                        <span key={sev} className="flex items-center gap-0.5 text-xs">
                          <A11ySeverityBadge severity={sev} />
                          <span className="tabular-nums">{s.summary[sev]}</span>
                        </span>
                      ))}
                      {SEVERITIES.every((sev) => s.summary[sev] === 0) && (
                        <span className="text-xs text-green-600 dark:text-green-400">No issues</span>
                      )}
                    </span>
                  )}
                  {s.status === 'cancelled' && <span className="text-xs text-muted-foreground">cancelled</span>}
                  <span
                    className={`w-10 text-right font-semibold tabular-nums ${score != null ? scoreColor(score) : 'text-muted-foreground'}`}
                    title="Page score"
                  >
                    {score ?? '—'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(s)}
                    aria-label={`Delete scan of ${s.url} from ${date}`}
                    className="text-xs px-2 py-1 border border-destructive text-destructive rounded hover:bg-destructive/10 transition-colors"
                  >
                    Delete
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={deleteTarget !== null}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        message={`Delete the scan of ${deleteTarget?.url ?? ''}? This cannot be undone.`}
      />
    </div>
  )
}
