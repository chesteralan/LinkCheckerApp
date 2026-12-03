import { useId, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useStore } from '@/hooks/useStore'
import { useRun } from '@/hooks/useRun'
import { Modal } from '@/components/Modal'
import { ProgressBar } from '@/components/ProgressBar'
import { ResultsTable } from '@/components/ResultsTable'
import { scrapeLinks, normalizeUrl } from '@/lib/tauri'
import { resolveUrl } from '@/utils/resolveUrl'
import { LiveSummary } from '@/components/LiveSummary'

function parseUrls(text: string): string[] {
  return text
    .split('\n')
    .map((u) => normalizeUrl(u))
    .filter(Boolean)
}

export function QuickAuditPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { checkTemplates, createTargetList, createAudit, loading } = useStore()
  const runner = useRun()
  const uid = useId()
  const quickPath = `/check-templates/${id}/quick-audit`
  const [urlsText, setUrlsText] = useState('')
  const [showScraper, setShowScraper] = useState(false)
  const [scrapeUrl, setScrapeUrl] = useState('')
  const [scraping, setScraping] = useState(false)
  const [mode, setMode] = useState<'sequential' | 'batch'>('batch')
  const [batchSize, setBatchSize] = useState(5)
  const [timeoutSecs, setTimeoutSecs] = useState(10)
  const [headers, setHeaders] = useState<Record<string, string>>({})
  const [headerKey, setHeaderKey] = useState('')
  const [headerVal, setHeaderVal] = useState('')
  const [cookies, setCookies] = useState<{ key: string; value: string }[]>([])
  const [cookieKey, setCookieKey] = useState('')
  const [cookieVal, setCookieVal] = useState('')
  const [showSaveModal, setShowSaveModal] = useState(false)
  const [saveAuditName, setSaveAuditName] = useState('')
  const [saveTargetListName, setSaveTargetListName] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Results show only on the template page that started the run (A-27).
  const ownsRun = runner.runId != null && runner.ownerKey === quickPath
  const thisRun = ownsRun ? runner.run : null
  const thisRunning = ownsRun && runner.running
  const otherRunning = runner.running && !ownsRun

  const template = checkTemplates.find((ct) => ct.id === id)

  if (loading) {
    return <div className="text-muted-foreground">Loading...</div>
  }

  if (!template) {
    return <div className="text-muted-foreground">Template not found.</div>
  }
  const t = template

  const config = () => ({
    mode,
    batchSize: Math.max(1, batchSize || 1),
    timeoutSecs: Math.max(1, timeoutSecs || 1),
    headers,
    cookies,
  })

  async function handleSaveAudit() {
    const name = saveAuditName.trim()
    const tlName = saveTargetListName.trim() || name
    if (!name || saving) return
    // Same normalisation as Run, so the saved list matches what was checked (A-68).
    const urls = parseUrls(urlsText)
    if (urls.length === 0) return
    setSaving(true)
    setError(null)
    try {
      const tl = await createTargetList(tlName, urls)
      await createAudit(name, tl.id, t.id, config())
      setShowSaveModal(false)
      setSaveAuditName('')
      setSaveTargetListName('')
    } catch (e) {
      setError(`Could not save the audit: ${String(e)}`)
    } finally {
      setSaving(false)
    }
  }

  async function handleRun() {
    const urls = parseUrls(urlsText)
    if (urls.length === 0 || runner.running) return
    setError(null)
    await runner.startQuick(urls, t.checks, config(), undefined, undefined, quickPath)
  }

  async function handleScrape() {
    if (!scrapeUrl.trim()) return
    setScraping(true)
    setError(null)
    try {
      const sourceUrl = normalizeUrl(scrapeUrl)
      const links = await scrapeLinks(sourceUrl)
      const resolved = links.map((l) => resolveUrl(l, sourceUrl))
      setUrlsText((prev) => {
        const existing = prev.trim() ? prev + '\n' : ''
        return existing + resolved.join('\n')
      })
    } catch (e) {
      console.error(e)
      setError(`Could not scrape links: ${String(e)}`)
    } finally {
      setScraping(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate('/check-templates')} className="text-sm text-primary hover:underline">
            &larr; Back
          </button>
          <h2 className="text-2xl font-bold">Quick Audit</h2>
        </div>
      </div>

      <div className="border border-border rounded-lg p-4 space-y-4">
        <div>
          <h3 className="font-medium">{template.name}</h3>
          <p className="text-sm text-muted-foreground">
            {template.checks.length} selector{template.checks.length !== 1 ? 's' : ''}
          </p>
          <div className="flex flex-wrap gap-1 mt-1">
            {template.checks.map((c) => (
              <span key={c.id} className="inline-block px-2 py-0.5 bg-muted text-xs rounded-md" title={c.selector}>
                {c.label}: <code>{c.selector}</code>
              </span>
            ))}
          </div>
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between mb-1">
          <label htmlFor={`${uid}-urls`} className="text-sm text-muted-foreground">
            URLs (one per line)
          </label>
          <button
            type="button"
            onClick={() => setShowScraper(!showScraper)}
            aria-expanded={showScraper}
            className="text-xs text-primary hover:underline"
          >
            {showScraper ? 'Hide scraper' : 'Scrape links'}
          </button>
        </div>
        {showScraper && (
          <div className="flex gap-2 mb-2">
            <input
              type="text"
              placeholder="https://example.com/page"
              aria-label="Page to scrape links from"
              value={scrapeUrl}
              onChange={(e) => setScrapeUrl(e.target.value)}
              className="flex-1 px-3 py-2 border border-border rounded-md text-sm bg-background font-mono focus:outline-none focus:ring-2 focus:ring-primary"
            />
            <button
              type="button"
              onClick={handleScrape}
              disabled={!scrapeUrl.trim() || scraping}
              className="px-3 py-2 bg-primary text-primary-foreground rounded-md text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50 shrink-0"
            >
              {scraping ? 'Scanning...' : 'Scan'}
            </button>
          </div>
        )}
        <textarea
          id={`${uid}-urls`}
          placeholder="https://example.com&#10;https://example.org"
          value={urlsText}
          onChange={(e) => setUrlsText(e.target.value)}
          rows={6}
          className="w-full px-3 py-2 border border-border rounded-md text-sm bg-background font-mono focus:outline-none focus:ring-2 focus:ring-primary"
        />
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div>
          <label htmlFor={`${uid}-mode`} className="text-sm text-muted-foreground block mb-1">
            Mode
          </label>
          <select
            id={`${uid}-mode`}
            value={mode}
            onChange={(e) => setMode(e.target.value as 'sequential' | 'batch')}
            className="w-full px-3 py-2 border border-border rounded-md text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary"
          >
            <option value="sequential">Sequential</option>
            <option value="batch">Batch</option>
          </select>
        </div>
        {mode === 'batch' && (
          <div>
            <label htmlFor={`${uid}-batch`} className="text-sm text-muted-foreground block mb-1">
              Batch Size
            </label>
            <input
              id={`${uid}-batch`}
              type="number"
              min={1}
              max={20}
              value={batchSize}
              onChange={(e) => setBatchSize(Number(e.target.value))}
              className="w-full px-3 py-2 border border-border rounded-md text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>
        )}
        <div>
          <label htmlFor={`${uid}-timeout`} className="text-sm text-muted-foreground block mb-1">
            Timeout (s)
          </label>
          <input
            id={`${uid}-timeout`}
            type="number"
            min={1}
            max={120}
            value={timeoutSecs}
            onChange={(e) => setTimeoutSecs(Number(e.target.value))}
            className="w-full px-3 py-2 border border-border rounded-md text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>
      </div>

      <details className="border border-border rounded-lg p-3 text-sm">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground font-medium">
          Custom Headers {Object.keys(headers).length > 0 && `(${Object.keys(headers).length})`}
        </summary>
        <div className="mt-3 space-y-2">
          {Object.entries(headers).map(([k, v]) => (
            <div key={k} className="flex items-center gap-2 text-xs font-mono">
              <span className="text-primary">{k}</span>
              <span className="text-muted-foreground">:</span>
              <span className="flex-1 truncate">{v}</span>
              <button
                onClick={() => {
                  const next = { ...headers }
                  delete next[k]
                  setHeaders(next)
                }}
                aria-label={`Remove header ${k}`}
                className="text-destructive hover:underline shrink-0"
              >
                <span aria-hidden="true">✕</span>
              </button>
            </div>
          ))}
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Header-Name"
              aria-label="New header name"
              value={headerKey}
              onChange={(e) => setHeaderKey(e.target.value)}
              className="flex-1 px-2 py-1 border border-border rounded text-xs bg-background font-mono focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <input
              type="text"
              placeholder="Value"
              aria-label="New header value"
              value={headerVal}
              onChange={(e) => setHeaderVal(e.target.value)}
              className="flex-1 px-2 py-1 border border-border rounded text-xs bg-background font-mono focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <button
              onClick={() => {
                if (!headerKey.trim()) return
                setHeaders((prev) => ({ ...prev, [headerKey.trim()]: headerVal }))
                setHeaderKey('')
                setHeaderVal('')
              }}
              className="px-2 py-1 bg-primary text-primary-foreground rounded text-xs font-medium hover:opacity-90 transition-opacity shrink-0"
            >
              Add<span className="sr-only"> header</span>
            </button>
          </div>
        </div>
      </details>

      <details className="border border-border rounded-lg p-3 text-sm">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground font-medium">
          Cookies {cookies.length > 0 && `(${cookies.length})`}
        </summary>
        <div className="mt-3 space-y-2">
          {cookies.map((c, i) => (
            <div key={i} className="flex items-center gap-2 text-xs font-mono">
              <span className="text-primary">{c.key}</span>
              <span className="text-muted-foreground">=</span>
              <span className="flex-1 truncate">{c.value}</span>
              <button
                onClick={() => setCookies((prev) => prev.filter((_, j) => j !== i))}
                aria-label={`Remove cookie ${c.key}`}
                className="text-destructive hover:underline shrink-0"
              >
                <span aria-hidden="true">✕</span>
              </button>
            </div>
          ))}
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Name"
              aria-label="New cookie name"
              value={cookieKey}
              onChange={(e) => setCookieKey(e.target.value)}
              className="flex-1 px-2 py-1 border border-border rounded text-xs bg-background font-mono focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <input
              type="text"
              placeholder="Value"
              aria-label="New cookie value"
              value={cookieVal}
              onChange={(e) => setCookieVal(e.target.value)}
              className="flex-1 px-2 py-1 border border-border rounded text-xs bg-background font-mono focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <button
              onClick={() => {
                if (!cookieKey.trim()) return
                setCookies((prev) => [...prev, { key: cookieKey.trim(), value: cookieVal }])
                setCookieKey('')
                setCookieVal('')
              }}
              className="px-2 py-1 bg-primary text-primary-foreground rounded text-xs font-medium hover:opacity-90 transition-opacity shrink-0"
            >
              Add<span className="sr-only"> cookie</span>
            </button>
          </div>
        </div>
      </details>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {ownsRun && runner.error && (
        <div role="alert" className="flex items-center justify-between gap-2 text-sm text-destructive">
          <span>Run failed: {runner.error}</span>
          <button onClick={runner.clearError} className="text-xs underline hover:no-underline">
            Dismiss
          </button>
        </div>
      )}

      {otherRunning && runner.runPagePath && (
        <p className="text-sm text-muted-foreground">
          Another run is in progress.{' '}
          <button onClick={() => navigate(runner.runPagePath!)} className="text-primary hover:underline">
            View it
          </button>
        </p>
      )}

      <div className="flex gap-2">
        {thisRunning ? (
          <button
            onClick={runner.cancel}
            className="px-4 py-2 bg-destructive text-destructive-foreground rounded-md text-sm font-medium hover:opacity-90 transition-opacity"
          >
            Cancel
          </button>
        ) : (
          <>
            <button
              onClick={handleRun}
              disabled={!urlsText.trim() || otherRunning}
              className="px-4 py-2 bg-primary text-primary-foreground rounded-md text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              Run
            </button>
            <button
              onClick={() => setShowSaveModal(true)}
              disabled={!urlsText.trim()}
              className="px-4 py-2 border border-border rounded-md text-sm hover:bg-muted transition-colors disabled:opacity-50"
            >
              Save as Audit
            </button>
          </>
        )}
      </div>

      {thisRunning && runner.progress && (
        <ProgressBar checked={runner.progress.checked} total={runner.progress.total} />
      )}

      {(thisRun || thisRunning) && (
        <div className="space-y-3">
          <LiveSummary results={thisRun?.results ?? []} />
          <ResultsTable results={thisRun?.results ?? []} selectors={template.checks} />
        </div>
      )}

      <Modal open={showSaveModal} onClose={() => setShowSaveModal(false)} title="Save as Audit">
        <div className="space-y-4">
          <input
            type="text"
            placeholder="Audit name"
            aria-label="Audit name"
            value={saveAuditName}
            onChange={(e) => setSaveAuditName(e.target.value)}
            autoFocus
            className="w-full px-3 py-2 border border-border rounded-md text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <input
            type="text"
            placeholder="Target list name (optional)"
            aria-label="Target list name (optional)"
            value={saveTargetListName}
            onChange={(e) => setSaveTargetListName(e.target.value)}
            className="w-full px-3 py-2 border border-border rounded-md text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <div className="flex gap-2">
            <button
              onClick={handleSaveAudit}
              disabled={!saveAuditName.trim() || saving}
              className="px-4 py-2 bg-primary text-primary-foreground rounded-md text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              Save
            </button>
            <button
              onClick={() => setShowSaveModal(false)}
              className="px-4 py-2 border border-border rounded-md text-sm hover:bg-muted transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
