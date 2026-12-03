import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

type Handler = (event: { payload: unknown }) => void
const handlers = new Map<string, Set<Handler>>()

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: Handler) => {
    if (!handlers.has(name)) handlers.set(name, new Set())
    handlers.get(name)!.add(cb)
    return () => handlers.get(name)?.delete(cb)
  }),
}))

const targetLists = [{ id: 'tl1', name: 'Main', urls: ['https://a.test', 'https://b.test'] }]
vi.mock('@/hooks/useStore', () => ({
  useStore: () => ({ targetLists, loading: false }),
}))

vi.mock('@/lib/tauri', () => ({
  listA11yAudits: vi.fn(),
  listA11yReports: vi.fn(),
  createA11yAudit: vi.fn(),
  updateA11yAudit: vi.fn(),
  deleteA11yAudit: vi.fn(),
  runA11yAudit: vi.fn(),
  cancelA11yRun: vi.fn(),
  getA11yReport: vi.fn(),
}))

import * as api from '@/lib/tauri'
import { AccessibilityPage } from '@/pages/AccessibilityPage'
import { A11yRunPage } from '@/pages/A11yRunPage'
import { A11yRunProvider } from '@/hooks/A11yRunProvider'

const mocked = api as unknown as Record<string, ReturnType<typeof vi.fn>>

function emit(name: string, payload: unknown) {
  for (const cb of [...(handlers.get(name) ?? [])]) cb({ payload })
}

const audit = {
  id: 'audit-1',
  name: 'Site audit',
  targetListId: 'tl1',
  engine: 'static',
  a11yConfig: { minSeverity: 'minor', categories: [], standards: [] },
  config: { mode: 'batch', batchSize: 5, timeoutSecs: 10, headers: {}, cookies: [] },
  createdAt: '2026-01-01T00:00:00Z',
  pinned: false,
}

function renderPage() {
  return render(
    <A11yRunProvider>
      <MemoryRouter initialEntries={['/accessibility']}>
        <Routes>
          <Route path="/accessibility" element={<AccessibilityPage />} />
          <Route path="/accessibility/audits/:auditId/run" element={<A11yRunPage />} />
          <Route path="/accessibility/reports/:reportId" element={<p>Report page</p>} />
        </Routes>
      </MemoryRouter>
    </A11yRunProvider>,
  )
}

const pageResult = (url: string, issues: unknown[] = [], error: string | null = null) => ({
  url,
  pageTitle: null,
  status: error ? null : 200,
  statusText: error ? 'error' : 'OK',
  responseTimeMs: 1200,
  error,
  issues,
})

const issue = (severity: string) => ({
  issueType: 'image-alt',
  element: 'img',
  selector: 'img',
  message: 'Images must have alternate text',
  severity,
  wcag: '1.1.1',
  standards: [],
  helpUrl: null,
})

describe('AccessibilityPage', () => {
  beforeEach(() => {
    handlers.clear()
    for (const fn of Object.values(mocked)) fn.mockReset()
    mocked.listA11yAudits.mockResolvedValue([audit])
    mocked.listA11yReports.mockResolvedValue([])
    mocked.cancelA11yRun.mockResolvedValue(undefined)
  })

  it('opens the run page and lists scanned pages as they finish', async () => {
    let resolveRun!: () => void
    mocked.runA11yAudit.mockImplementation(() => {
      // Listeners must already be in place when the command starts (A-63).
      expect(handlers.get('a11y:result')?.size).toBe(1)
      return new Promise<void>((r) => (resolveRun = r))
    })
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Run Audit' }))
    expect(await screen.findByRole('heading', { name: 'Scanning Site audit' })).toBeInTheDocument()
    expect(mocked.runA11yAudit).toHaveBeenCalledWith('audit-1')
    expect(screen.getByText('Waiting for the first page...')).toBeInTheDocument()

    act(() => {
      emit('a11y:progress', { reportId: 'r1', checked: 1, total: 2, rerun: false })
      emit('a11y:result', {
        ...pageResult('https://a.test', [issue('critical'), issue('minor')]),
        reportId: 'r1',
        rerun: false,
      })
      // A re-run from a report page, or another job, must not show up here.
      emit('a11y:result', { ...pageResult('https://rerun.test'), reportId: 'other', rerun: true })
      emit('a11y:result', { ...pageResult('https://stale.test'), reportId: 'r-stale', rerun: false })
    })
    expect(screen.getByText('https://a.test')).toBeInTheDocument()
    expect(screen.queryByText('https://rerun.test')).not.toBeInTheDocument()
    expect(screen.queryByText('https://stale.test')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('1 / 2 pages scanned')

    act(() => {
      emit('a11y:result', { ...pageResult('https://b.test', [], 'HTTP 404 Not Found'), reportId: 'r1', rerun: false })
    })
    const rows = within(screen.getByRole('list', { name: 'Scanned pages' })).getAllByRole('listitem')
    // Newest first
    expect(rows[0]).toHaveTextContent('https://b.test')
    expect(rows[0]).toHaveTextContent('HTTP 404 Not Found')
    expect(rows[1]).toHaveTextContent('https://a.test')
    expect(screen.getByText('1 errored')).toBeInTheDocument()

    act(() => {
      emit('a11y:complete', {
        id: 'r1',
        auditId: 'audit-1',
        startedAt: 's',
        completedAt: 'c',
        status: 'completed',
        results: [],
        summary: {},
      })
    })
    await act(async () => resolveRun())

    expect(await screen.findByRole('heading', { name: 'Scan of Site audit complete' })).toBeInTheDocument()
    expect(mocked.getA11yReport).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Open report' }))
    expect(await screen.findByText('Report page')).toBeInTheDocument()
  })

  it('cancels from the run page', async () => {
    mocked.runA11yAudit.mockReturnValue(new Promise(() => {}))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Run Audit' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(mocked.cancelA11yRun).toHaveBeenCalled())
    expect(screen.getByRole('button', { name: 'Cancelling...' })).toBeDisabled()
  })

  it('shows the rejection message and does not stay stuck in Scanning (A-63)', async () => {
    mocked.runA11yAudit.mockRejectedValue('An accessibility run is already in progress')
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Run Audit' }))

    expect(await screen.findByText('An accessibility run is already in progress')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Scan of Site audit failed' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open report' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '← Accessibility' }))
    expect(await screen.findByRole('button', { name: 'Run Audit' })).toBeEnabled()
  })

  it('shows a link back to a scan that is still running', async () => {
    mocked.runA11yAudit.mockReturnValue(new Promise(() => {}))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Run Audit' }))
    fireEvent.click(await screen.findByRole('button', { name: '← Accessibility' }))

    expect(await screen.findByText(/Scanning Site audit/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Running...' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'View progress' }))
    expect(await screen.findByRole('heading', { name: 'Scanning Site audit' })).toBeInTheDocument()
  })

  it('offers the IBM Equal Access engine and saves it', async () => {
    mocked.updateA11yAudit.mockResolvedValue({ ...audit, engine: 'equal-access' })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Site audit' }))

    const engine = screen.getByLabelText('Engine')
    expect([...(engine as HTMLSelectElement).options].map((o) => o.value)).toEqual([
      'static',
      'axe-core',
      'equal-access',
    ])
    fireEvent.change(engine, { target: { value: 'equal-access' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(mocked.updateA11yAudit).toHaveBeenCalled())
    expect(mocked.updateA11yAudit.mock.calls[0][0]).toMatchObject({ id: 'audit-1', engine: 'equal-access' })
  })

  it('duplicates an audit with all its settings', async () => {
    const source = {
      ...audit,
      engine: 'equal-access',
      a11yConfig: { minSeverity: 'serious', categories: ['forms'], standards: ['wcag22'] },
      originOverride: 'https://staging.test',
      urlPostfix: '?a11y=1',
      folder: 'Team',
      pinned: true,
    }
    mocked.listA11yAudits.mockResolvedValue([source])
    mocked.createA11yAudit.mockResolvedValue({ ...source, id: 'audit-2', name: 'Site audit (copy)' })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Duplicate Site audit' }))

    await waitFor(() => expect(mocked.createA11yAudit).toHaveBeenCalledTimes(1))
    expect(mocked.createA11yAudit.mock.calls[0][0]).toEqual({
      name: 'Site audit (copy)',
      targetListId: 'tl1',
      engine: 'equal-access',
      a11yConfig: source.a11yConfig,
      config: source.config,
      originOverride: 'https://staging.test',
      urlPostfix: '?a11y=1',
      folder: 'Team',
    })
    await waitFor(() => expect(mocked.listA11yAudits).toHaveBeenCalledTimes(2))
  })

  it('shows an error when duplicating fails', async () => {
    mocked.createA11yAudit.mockRejectedValue('disk full')
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Duplicate Site audit' }))
    expect(await screen.findByText('Could not duplicate "Site audit": disk full')).toBeInTheDocument()
  })

  it('does not let the last rule category be unchecked (A-64)', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Site audit' }))

    const all = screen.getByLabelText('All categories')
    expect(all).toBeChecked()
    fireEvent.click(all) // explicit selection of every category
    expect(all).not.toBeChecked()

    for (const name of ['Document', 'Headings', 'Landmarks', 'ARIA', 'Interactive', 'Media', 'Tables']) {
      fireEvent.click(screen.getByLabelText(name))
    }
    const forms = screen.getByLabelText('Forms')
    expect(forms).toBeChecked()
    expect(forms).toBeDisabled()
    expect(screen.getByLabelText('Document')).not.toBeChecked()
  })
})
