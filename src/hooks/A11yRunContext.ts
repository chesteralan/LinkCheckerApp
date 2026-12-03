import { createContext } from 'react'
import type { A11yAudit, A11yPageResult, A11yReport } from '@/types'

export interface A11yRunState {
  /** Audit of the current (or last) scan; null before the first scan. */
  audit: A11yAudit | null
  running: boolean
  /** True from Cancel until the backend has saved the partial report. */
  cancelling: boolean
  /** Report id, adopted from the first event of the scan. */
  reportId: string | null
  progress: { checked: number; total: number } | null
  /** Scanned pages, in the order they finished. */
  results: A11yPageResult[]
  /** The saved report, once the scan has completed or been cancelled. */
  report: A11yReport | null
  /** Why the scan failed to start or finish, if it did. */
  error: string | null
}

export interface A11yRunContextValue extends A11yRunState {
  /**
   * Starts scanning `audit`. `run` invokes the backend command; it defaults to running the saved
   * audit (`runA11yAudit`). Single-URL scans pass a synthetic audit with id `SINGLE_URL_AUDIT_ID`
   * and a `run` that calls `runA11ySingleScan`. Returns false (and does nothing) while another scan
   * is running.
   */
  start: (audit: A11yAudit, run?: () => Promise<A11yReport | void>) => boolean
  cancel: () => Promise<void>
}

export const A11yRunContext = createContext<A11yRunContextValue | null>(null)
