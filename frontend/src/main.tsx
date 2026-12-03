import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { setupListeners } from '@reduxjs/toolkit/query'
import { Provider } from 'react-redux'
import { BrowserRouter } from 'react-router-dom'
import { App } from './App'
import { startIdentitySync } from './app/identitySync'
import { makeStore } from './app/store'
import './index.css'

const store = makeStore()
setupListeners(store.dispatch) // enables refetchOnFocus / refetchOnReconnect
startIdentitySync(store) // other tabs logging in or out

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider store={store}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </Provider>
  </StrictMode>,
)
