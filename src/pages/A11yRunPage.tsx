import { useNavigate, useParams } from 'react-router-dom'
import { useA11yRun } from '@/hooks/useA11yRun'
import { useStore } from '@/hooks/useStore'
import { A11yIssuesList, A11ySeverityBadge } from '@/components/A11yIssuesList'
import { SINGLE_URL_AUDIT_ID, a11yEngineLabel } from '@/utils/constants'
import type { A11yPageResult } from '@/types'

const SEVERITIES = ['critical', 'serious', 'moderate', 'minor'] as const

function severityCounts(issues: A11yPageResult['issues']) {
  const counts: Record<string, number> = {}
  for (const i of issues) {
    // Issues without a severity are shown as minor, matching A11ySeverityBadge.
    const severity = i.severity || 'minor'
    counts[severity] = (counts[severity] ?? 0) + 1
  }
  return counts
}

function ScannedPageRow({ result, index }: { result: A11yPageResult; index: number }) {
  const counts = severityCounts(result.issues)
  return (
    <li className="border border-border rounded-md">
      <details>
        <summary className="flex items-center gap-3 px-3 py-2 text-sm cursor-pointer hover:bg-muted/40">
          <span className="text-xs text-muted-foreground tabular-nums w-8 shrink-0">{index}</span>
          <span className="min-w-0 flex-1 truncate" title={result.url}>
            {result.pageTitle ? (
              <>
                <span className="font-medium">{result.pageTitle}</span>{' '}
                <span className="text-xs text-muted-foreground">{result.url}</span>
              </>
            ) : (
              result.url
            )}
          </span>
          {result.error ? (
            <span className="text-xs text-destructive truncate max-w-[40%]" title={result.error}>
              {result.error}
            </span>
          ) : result.issues.length === 0 ? (
            <span className="text-xs text-green-600 dark:text-green-400">No issues</span>
          ) : (
            <span className="flex items-center gap-1 shrink-0">
              {SEVERITIES.filter((s) => counts[s]).map((s) => (
                <span key={s} className="flex items-center gap-0.5 text-xs">
                  <A11ySeverityBadge severity={s} />
                  <span className="tabular-nums">{counts[s]}</span>
                </span>
              ))}
            </span>
          )}
          <span className="text-xs text-muted-foreground tabular-nums w-16 text-right shrink-0">
            {result.status ?? '—'}
            {result.responseTimeMs != null && ` · ${(result.responseTimeMs / 1000).toFixed(1)}s`}
          </span>
        </summary>
        <div className="px-3 pb-3">
          {result.error ? (
            <p className="text-sm text-destructive">{result.error}</p>
          ) : result.issues.length === 0 ? (
            <p className="text-sm text-muted-foreground">No issues found on this page.</p>
          ) : (
            <>
              <A11yIssuesList issues={result.issues} maxHeight="24rem" />
              {result.truncated && (
                <p className="text-xs text-muted-foreground mt-2">
                  Results truncated: the engine stopped recording issues for this page after its limit.
                </p>
              )}
            </>
          )}
        </div>
      </details>
    </li>
  )
}

/** Live view of the accessibility scan started from the Accessibility page. */
export function A11yRunPage() {
  const { auditId } = useParams<{ auditId: string }>()
  const navigate = useNavigate()
  const run = useA11yRun()
  const { targetLists } = useStore()

  const single = auditId === SINGLE_URL_AUDIT_ID
  const back = (
    <button
      type="button"
      onClick={() => navigate(single ? '/accessibility/single' : '/accessibility')}
      className="text-sm text-muted-foreground hover:text-foreground"
    >
      {single ? '← Single URL scans' : '← Accessibility'}
    </button>
  )

  if (!run.audit || run.audit.id !== auditId) {
    return (
      <div className="space-y-4">
        {back}
        <p className="text-muted-foreground text-sm">
          {single
            ? 'No single URL scan is running. Start one from the Single URL scans page.'
            : 'No scan of this audit is running. Start one from the Accessibility page.'}
        </p>
      </div>
    )
  }

  const { audit, running, cancelling, progress, results, report, error } = run
  const targetList = targetLists.find((t) => t.id === audit.targetListId)
  const issueTotals = severityCounts(results.flatMap((r) => r.issues))
  const issueCount = results.reduce((n, r) => n + r.issues.length, 0)
  const errored = results.filter((r) => r.error).length
  const total = single ? 1 : (progress?.total ?? report?.results.length ?? targetList?.urls.length ?? 0)
  const pct = total > 0 ? Math.min(100, (results.length / total) * 100) : 0

  let heading = `Scanning ${audit.name}`
  if (!running) {
    if (error) heading = `Scan of ${audit.name} failed`
    else if (report?.status === 'cancelled') heading = `Scan of ${audit.name} cancelled`
    else heading = `Scan of ${audit.name} complete`
  }

  return (
    <div className="space-y-6">
      {back}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{heading}</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {single ? 'Single URL scan' : (targetList?.name ?? 'Unknown list')} · Engine:{' '}
            {a11yEngineLabel(audit.engine)} · {audit.a11yConfig?.minSeverity ?? 'minor'}+ severity
          </p>
        </div>
        {running ? (
          <button
            type="button"
            onClick={() => run.cancel()}
            disabled={cancelling}
            className="px-3 py-1.5 bg-destructive text-destructive-foreground rounded-md text-sm font-medium hover:opacity-90 disabled:opacity-50 shrink-0"
          >
            {cancelling ? 'Cancelling...' : 'Cancel'}
          </button>
        ) : (
          report && (
            <button
              type="button"
              onClick={() => navigate(`/accessibility/reports/${report.id}`)}
              className="px-3 py-1.5 bg-primary text-primary-foreground rounded-md text-sm font-medium hover:opacity-90 shrink-0"
            >
              Open report
            </button>
          )
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="border border-destructive/40 bg-destructive/5 rounded-lg p-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      <div className="border border-border rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between gap-3 text-sm flex-wrap">
          <span className="flex items-center gap-2" role="status" aria-live="polite">
            {running && <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" aria-hidden="true" />}
            {results.length}
            {total > 0 && ` / ${total}`} pages scanned
            {running && cancelling && <span className="text-muted-foreground">· stopping after the current page</span>}
          </span>
          <span className="flex items-center gap-3 text-xs text-muted-foreground">
            <span>{issueCount} issues</span>
            {SEVERITIES.map((s) => (
              <span key={s} className="flex items-center gap-1">
                <A11ySeverityBadge severity={s} />
                <span className="tabular-nums">{issueTotals[s] ?? 0}</span>
              </span>
            ))}
            {errored > 0 && <span className="text-destructive">{errored} errored</span>}
          </span>
        </div>
        <div
          className="w-full h-1.5 bg-muted rounded-full overflow-hidden"
          role="progressbar"
          aria-label="Accessibility scan progress"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={results.length}
        >
          <div className="h-full bg-primary rounded-full transition-all" style={{ width: `${pct}%` }} />
        </div>
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-medium text-muted-foreground">Scanned pages</h2>
        {results.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {running ? 'Waiting for the first page...' : 'No pages were scanned.'}
          </p>
        ) : (
          <ol className="space-y-1.5" aria-label="Scanned pages">
            {results
              .map((r, i) => ({ r, n: i + 1 }))
              .reverse()
              .map(({ r, n }) => (
                <ScannedPageRow key={`${n}-${r.url}`} result={r} index={n} />
              ))}
          </ol>
        )}
      </section>
    </div>
  )
}
