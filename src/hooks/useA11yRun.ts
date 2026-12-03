import { useContext } from 'react'
import { A11yRunContext, type A11yRunContextValue } from './A11yRunContext'

export function useA11yRun(): A11yRunContextValue {
  const ctx = useContext(A11yRunContext)
  if (!ctx) throw new Error('useA11yRun must be used within an A11yRunProvider')
  return ctx
}
