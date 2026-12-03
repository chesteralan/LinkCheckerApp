import { describe, it, expect } from 'vitest'
import { pageScore, singlePageScore } from '@/utils/a11yScore'
import type { A11yIssue } from '@/types'

const issue = (severity: A11yIssue['severity']): A11yIssue => ({
  issueType: 't',
  element: 'x',
  selector: 'x',
  message: 'm',
  severity,
})

describe('singlePageScore', () => {
  it('matches pageScore for the same issues', () => {
    const issues = [issue('critical'), issue('serious'), issue('serious'), issue('moderate'), issue('minor')]
    expect(singlePageScore({ critical: 1, serious: 2, moderate: 1, minor: 1 }, true)).toBe(pageScore(issues))
  })

  it('floors at 0 and is null for pages that could not be scored', () => {
    expect(singlePageScore({ critical: 20, serious: 0, moderate: 0, minor: 0 }, true)).toBe(0)
    expect(singlePageScore({ critical: 0, serious: 0, moderate: 0, minor: 0 }, true)).toBe(100)
    expect(singlePageScore({ critical: 0, serious: 0, moderate: 0, minor: 0 }, false)).toBeNull()
  })
})
