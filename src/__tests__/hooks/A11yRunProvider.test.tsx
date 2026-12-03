import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'

type Handler = (event: { payload: unknown }) => void
const handlers = new Map<string, Set<Handler>>()

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: Handler) => {
    if (!handlers.has(name)) handlers.set(name, new Set())
    handlers.get(name)!.add(cb)
    return () => handlers.get(name)?.delete(cb)
  }),
}))

vi.mock('@/lib/tauri', () => ({
  runA11yAudit: vi.fn(),
  cancelA11yRun: vi.fn(),
  getA11yReport: vi.fn(),
}))

import * as api from '@/lib/tauri'
import { A11yRunProvider } from '@/hooks/A11yRunProvider'
import { useA11yRun } from '@/hooks/useA11yRun'
import type { A11yAudit } from '@/types'

const mocked = api as unknown as Record<string, ReturnType<typeof vi.fn>>

function emit(name: string, payload: unknown) {
  for (const cb of [...(handlers.get(name) ?? [])]) cb({ payload })
}

const wrapper = ({ children }: { children: ReactNode }) => <A11yRunProvider>{children}</A11yRunProvider>

const audit = { id: 'audit-1', name: 'Site audit' } as A11yAudit
const savedReport = { id: 'r1', auditId: 'audit-1', status: 'completed', results: [] }

describe('A11yRunProvider', () => {
  beforeEach(() => {
    handlers.clear()
    for (const fn of Object.values(mocked)) fn.mockReset()
    mocked.cancelA11yRun.mockResolvedValue(undefined)
  })

  it('ignores a second start while a scan is running', async () => {
    mocked.runA11yAudit.mockReturnValue(new Promise(() => {}))
    const { result } = renderHook(() => useA11yRun(), { wrapper })

    let first = false
    let second = true
    act(() => {
      first = result.current.start(audit)
      second = result.current.start({ ...audit, id: 'audit-2' })
    })
    expect(first).toBe(true)
    expect(second).toBe(false)
    await waitFor(() => expect(mocked.runA11yAudit).toHaveBeenCalledTimes(1))
    expect(result.current.audit?.id).toBe('audit-1')
    expect(result.current.running).toBe(true)
  })

  it('loads the saved report when a11y:complete has not arrived by the time the command resolves', async () => {
    mocked.runA11yAudit.mockImplementation(async () => {
      emit('a11y:progress', { reportId: 'r1', checked: 1, total: 1, rerun: false })
    })
    mocked.getA11yReport.mockResolvedValue(savedReport)
    const { result } = renderHook(() => useA11yRun(), { wrapper })

    act(() => {
      result.current.start(audit)
    })
    await waitFor(() => expect(result.current.running).toBe(false))
    expect(mocked.getA11yReport).toHaveBeenCalledWith('r1')
    expect(result.current.report).toEqual(savedReport)
    expect(result.current.reportId).toBe('r1')
    expect(handlers.get('a11y:result')?.size ?? 0).toBe(0)
  })

  it('keeps the results of the last scan after it ends and clears them on the next start', async () => {
    mocked.runA11yAudit.mockImplementation(async () => {
      emit('a11y:result', { url: 'https://a.test', issues: [], reportId: 'r1', rerun: false })
      emit('a11y:complete', savedReport)
    })
    const { result } = renderHook(() => useA11yRun(), { wrapper })

    act(() => {
      result.current.start(audit)
    })
    await waitFor(() => expect(result.current.running).toBe(false))
    expect(result.current.results.map((r) => r.url)).toEqual(['https://a.test'])
    expect(result.current.report).toEqual(savedReport)

    mocked.runA11yAudit.mockReturnValue(new Promise(() => {}))
    act(() => {
      result.current.start(audit)
    })
    expect(result.current.results).toEqual([])
    expect(result.current.report).toBeNull()
    expect(result.current.running).toBe(true)
  })

  it('runs a custom command and keeps the report it resolves with', async () => {
    const report = { ...savedReport, id: 'single-1', auditId: 'single-url' }
    const run = vi.fn().mockResolvedValue(report)
    const { result } = renderHook(() => useA11yRun(), { wrapper })

    act(() => {
      result.current.start({ ...audit, id: 'single-url', name: 'https://a.test/' }, run)
    })
    await waitFor(() => expect(result.current.running).toBe(false))
    expect(run).toHaveBeenCalledTimes(1)
    expect(mocked.runA11yAudit).not.toHaveBeenCalled()
    expect(mocked.getA11yReport).not.toHaveBeenCalled()
    expect(result.current.report).toEqual(report)
  })

  it('reports a failed cancel and stays running', async () => {
    mocked.runA11yAudit.mockReturnValue(new Promise(() => {}))
    mocked.cancelA11yRun.mockRejectedValue('nope')
    const { result } = renderHook(() => useA11yRun(), { wrapper })

    act(() => {
      result.current.start(audit)
    })
    await act(async () => {
      await result.current.cancel()
    })
    expect(result.current.error).toBe('Could not cancel: nope')
    expect(result.current.cancelling).toBe(false)
    expect(result.current.running).toBe(true)
  })
})
