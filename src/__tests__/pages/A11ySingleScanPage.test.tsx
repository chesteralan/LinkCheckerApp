import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useParams } from 'react-router-dom'

type Handler = (event: { payload: unknown }) => void
const handlers = new Map<string, Set<Handler>>()

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: Handler) => {
    if (!handlers.has(name)) handlers.set(name, new Set())
    handlers.get(name)!.add(cb)
    return () => handlers.get(name)?.delete(cb)
  }),
}))

vi.mock('@/hooks/useStore', () => ({
  useStore: () => ({ targetLists: [], loading: false }),
}))

vi.mock('@/lib/tauri', async () => {
  const actual = await vi.importActual<typeof import('@/lib/tauri')>('@/lib/tauri')
  return {
    normalizeUrl: actual.normalizeUrl,
    listA11ySingleScans: vi.fn(),
    runA11ySingleScan: vi.fn(),
    deleteA11yReport: vi.fn(),
    runA11yAudit: vi.fn(),
    cancelA11yRun: vi.fn(),
    getA11yReport: vi.fn(),
  }
})

import * as api from '@/lib/tauri'
import { A11ySingleScanPage } from '@/pages/A11ySingleScanPage'
import { A11yRunPage } from '@/pages/A11yRunPage'
import { A11yRunProvider } from '@/hooks/A11yRunProvider'

const mocked = api as unknown as Record<string, ReturnType<typeof vi.fn>>

function emit(name: string, payload: unknown) {
  for (const cb of [...(handlers.get(name) ?? [])]) cb({ payload })
}

const summary = (critical = 0, minor = 0) => ({
  totalPages: 1,
  pagesWithIssues: critical + minor > 0 ? 1 : 0,
  errored: 0,
  critical,
  serious: 0,
  moderate: 0,
  minor,
})

const scan = (id: string, url: string, extra: Record<string, unknown> = {}) => ({
  id,
  url,
  startedAt: '2026-01-02T00:00:00Z',
  timestampMs: 0,
  status: 'completed',
  engine: 'static',
  standards: [],
  minSeverity: 'minor',
  summary: summary(1, 2),
  pageStatus: 200,
  error: null,
  ...extra,
})

function DiffStub() {
  const { idA, idB } = useParams()
  return (
    <p>
      Diff {idA} vs {idB}
    </p>
  )
}

function renderPage() {
  return render(
    <A11yRunProvider>
      <MemoryRouter initialEntries={['/accessibility/single']}>
        <Routes>
          <Route path="/accessibility/single" element={<A11ySingleScanPage />} />
          <Route path="/accessibility/audits/:auditId/run" element={<A11yRunPage />} />
          <Route path="/accessibility/reports/diff/:idA/:idB" element={<DiffStub />} />
          <Route path="/accessibility/reports/:reportId" element={<p>Report page</p>} />
        </Routes>
      </MemoryRouter>
    </A11yRunProvider>,
  )
}

describe('A11ySingleScanPage', () => {
  beforeEach(() => {
    handlers.clear()
    localStorage.clear()
    for (const fn of Object.values(mocked)) if (typeof fn?.mockReset === 'function') fn.mockReset()
    mocked.listA11ySingleScans.mockResolvedValue([])
    mocked.deleteA11yReport.mockResolvedValue(undefined)
  })

  it('scans a URL with the chosen settings and shows it on the run page', async () => {
    let resolveScan!: (r: unknown) => void
    mocked.runA11ySingleScan.mockReturnValue(new Promise((r) => (resolveScan = r)))
    renderPage()

    fireEvent.change(screen.getByLabelText('URL to scan'), { target: { value: 'example.com/page' } })
    fireEvent.change(screen.getByLabelText('Engine'), { target: { value: 'equal-access' } })
    fireEvent.change(screen.getByLabelText('Minimum severity'), { target: { value: 'serious' } })
    fireEvent.click(screen.getByLabelText('WCAG 2.2'))
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }))

    expect(await screen.findByRole('heading', { name: 'Scanning https://example.com/page' })).toBeInTheDocument()
    expect(screen.getByText(/Single URL scan · Engine: IBM Equal Access/)).toBeInTheDocument()
    expect(mocked.runA11ySingleScan).toHaveBeenCalledWith({
      url: 'https://example.com/page',
      engine: 'equal-access',
      a11yConfig: { minSeverity: 'serious', categories: [], standards: ['wcag22'] },
      config: { mode: 'sequential', batchSize: 1, timeoutSecs: 10, headers: {}, cookies: [] },
    })
    // Settings are remembered for the next scan.
    expect(JSON.parse(localStorage.getItem('a11y-single-scan-settings')!)).toMatchObject({
      engine: 'equal-access',
      minSeverity: 'serious',
      standards: ['wcag22'],
    })

    act(() => {
      emit('a11y:result', {
        url: 'https://example.com/page',
        pageTitle: 'Page',
        status: 200,
        statusText: 'OK',
        responseTimeMs: 500,
        error: null,
        issues: [],
        reportId: 'r1',
        rerun: false,
      })
    })
    expect(screen.getByRole('status')).toHaveTextContent('1 / 1 pages scanned')

    await act(async () => resolveScan({ id: 'r1', auditId: 'single-url', status: 'completed', results: [] }))
    fireEvent.click(await screen.findByRole('button', { name: 'Open report' }))
    expect(await screen.findByText('Report page')).toBeInTheDocument()
  })

  it('restores the last-used settings', async () => {
    localStorage.setItem(
      'a11y-single-scan-settings',
      JSON.stringify({
        engine: 'axe-core',
        minSeverity: 'moderate',
        standards: ['section508', 'bogus'],
        timeoutSecs: 30,
      }),
    )
    renderPage()
    expect(screen.getByLabelText('Engine')).toHaveValue('axe-core')
    expect(screen.getByLabelText('Minimum severity')).toHaveValue('moderate')
    expect(screen.getByLabelText('Section 508')).toBeChecked()
    expect(screen.getByLabelText('Timeout (seconds)')).toHaveValue(30)
  })

  it('lists past scans and compares the two selected', async () => {
    mocked.listA11ySingleScans.mockResolvedValue([
      scan('s3', 'https://prod.test/p', { engine: 'axe-core' }),
      scan('s2', 'https://staging.test/p'),
      scan('s1', 'https://down.test/', { status: 'completed', pageStatus: null, error: 'HTTP 503' }),
    ])
    renderPage()

    const list = await screen.findByRole('list', { name: 'Scan history' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows).toHaveLength(3)
    // 1 critical + 2 minor → 100 - 10 - 2
    expect(rows[1]).toHaveTextContent('88')
    expect(rows[2]).toHaveTextContent('HTTP 503')
    expect(rows[2]).toHaveTextContent('—')

    const compare = screen.getByRole('button', { name: 'Compare selected' })
    expect(compare).toBeDisabled()
    const boxes = within(list).getAllByRole('checkbox')
    fireEvent.click(boxes[2])
    fireEvent.click(boxes[1])
    fireEvent.click(boxes[0]) // a third pick drops the oldest pick
    expect(boxes[2]).not.toBeChecked()
    expect(compare).toBeEnabled()
    expect(screen.getByText(/used different engines/)).toBeInTheDocument()

    fireEvent.click(compare)
    expect(await screen.findByText('Diff s2 vs s3')).toBeInTheDocument()
  })

  it('deletes a scan after confirmation', async () => {
    mocked.listA11ySingleScans.mockResolvedValueOnce([scan('s1', 'https://a.test/')]).mockResolvedValueOnce([])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /Delete scan of https:\/\/a.test\// }))
    fireEvent.click(screen.getByRole('button', { name: /^(Delete|Confirm)$/ }))
    await waitFor(() => expect(mocked.deleteA11yReport).toHaveBeenCalledWith('s1'))
    expect(await screen.findByText('No single URL scans yet.')).toBeInTheDocument()
  })
})
