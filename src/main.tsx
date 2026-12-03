import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import { StoreProvider } from './hooks/StoreProvider'
import { RunProvider } from './hooks/RunContext'
import { A11yRunProvider } from './hooks/A11yRunProvider'
import { ThemeProvider } from './hooks/ThemeContext'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <RunProvider>
          <A11yRunProvider>
            <StoreProvider>
              <App />
            </StoreProvider>
          </A11yRunProvider>
        </RunProvider>
      </ThemeProvider>
    </BrowserRouter>
  </StrictMode>,
)
