import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { cancelA11yRun, getA11yReport, runA11yAudit } from '@/lib/tauri'
import type { A11yAudit, A11yProgressEvent, A11yReport, A11yResultEvent } from '@/types'
import { A11yRunContext, type A11yRunState } from './A11yRunContext'

const IDLE: A11yRunState = {
  audit: null,
  running: false,
  cancelling: false,
  reportId: null,
  progress: null,
  results: [],
  report: null,
  error: null,
}

/**
 * Holds the state of the accessibility scan started from the app, so it keeps receiving events
 * while the user moves between pages. The backend runs one accessibility job at a time.
 */
export function A11yRunProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<A11yRunState>(IDLE)
  // Set synchronously in start() so a double click cannot start two scans.
  const runningRef = useRef(false)
  const unlisteners = useRef<UnlistenFn[]>([])

  const stopListening = useCallback(() => {
    unlisteners.current.forEach((u) => u())
    unlisteners.current = []
  }, [])
  useEffect(() => stopListening, [stopListening])

  const execute = useCallback(
    async (run: () => Promise<A11yReport | void>) => {
      // The backend assigns the report id; adopt it from the first event and ignore anything from
      // a different job (for example a re-run started from a report page, flagged `rerun: true`).
      let reportId: string | null = null
      const accept = (id: string, rerun: boolean) => {
        if (rerun) return false
        if (reportId === null) {
          reportId = id
          setState((s) => ({ ...s, reportId: id }))
        }
        return id === reportId
      }
      const final: { report: A11yReport | null } = { report: null }

      try {
        // Register listeners before invoking so a fast scan cannot slip past them.
        unlisteners.current.push(
          await listen<A11yProgressEvent>('a11y:progress', (e) => {
            if (!accept(e.payload.reportId, e.payload.rerun)) return
            setState((s) => ({ ...s, progress: { checked: e.payload.checked, total: e.payload.total } }))
          }),
        )
        unlisteners.current.push(
          await listen<A11yResultEvent>('a11y:result', (e) => {
            if (!accept(e.payload.reportId, e.payload.rerun)) return
            const { reportId: _r, rerun: _x, ...result } = e.payload
            void _r
            void _x
            setState((s) => ({ ...s, results: [...s.results, result] }))
          }),
        )
        unlisteners.current.push(
          await listen<A11yReport>('a11y:complete', (e) => {
            if (!accept(e.payload.id, false)) return
            final.report = e.payload
            setState((s) => ({ ...s, report: e.payload }))
          }),
        )
        // The command resolves only after the report is saved, and rejects with the same message
        // a11y:error carries, so the promise is the terminal signal.
        const returned = await run()
        if (returned && !final.report) final.report = returned

        // Events and IPC replies travel separately, so a11y:complete may still be on its way:
        // give it a moment, then load the saved report directly.
        if (!final.report) {
          await new Promise((resolve) => setTimeout(resolve, 250))
          if (!final.report && reportId) {
            final.report = await getA11yReport(reportId).catch(() => null)
          }
        }
        setState((s) => ({ ...s, running: false, cancelling: false, progress: null, report: final.report }))
      } catch (e) {
        setState((s) => ({ ...s, running: false, cancelling: false, progress: null, error: String(e) }))
      } finally {
        stopListening()
        runningRef.current = false
      }
    },
    [stopListening],
  )

  const start = useCallback(
    (audit: A11yAudit, run?: () => Promise<A11yReport | void>) => {
      if (runningRef.current) return false
      runningRef.current = true
      stopListening()
      setState({ ...IDLE, audit, running: true })
      void execute(run ?? (() => runA11yAudit(audit.id)))
      return true
    },
    [execute, stopListening],
  )

  const cancel = useCallback(async () => {
    if (!runningRef.current) return
    setState((s) => ({ ...s, cancelling: true }))
    try {
      await cancelA11yRun()
    } catch (e) {
      setState((s) => ({ ...s, cancelling: false, error: `Could not cancel: ${String(e)}` }))
    }
  }, [])

  return <A11yRunContext.Provider value={{ ...state, start, cancel }}>{children}</A11yRunContext.Provider>
}
