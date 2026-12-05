import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { setupListeners } from '@reduxjs/toolkit/query'
import { Provider } from 'react-redux'
import { BrowserRouter } from 'react-router-dom'
import { App } from './App'
import { startIdentitySync } from './app/identitySync'
import { makeStore } from './app/store'
import './index.css'

const isDemo = import.meta.env.VITE_DEMO === '1'

async function boot() {
  // Demo builds (static hosting, no server): answer the API inside the browser.
  const DemoPanel = isDemo ? (await import('./demo/DemoPanel')).DemoPanel : null
  if (isDemo) await (await import('./demo/start')).startDemo()

  const store = makeStore()
  setupListeners(store.dispatch) // enables refetchOnFocus / refetchOnReconnect
  startIdentitySync(store) // other tabs logging in or out

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Provider store={store}>
        <BrowserRouter>
          <App />
          {DemoPanel && <DemoPanel />}
        </BrowserRouter>
      </Provider>
    </StrictMode>,
  )
}

void boot()
