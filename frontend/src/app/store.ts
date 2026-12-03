import { combineReducers, configureStore } from '@reduxjs/toolkit'
import { baseApi } from '../api/baseApi'
import authReducer from '../features/auth/authSlice'
import contactAccessReducer from '../features/contacts/contactAccessSlice'
import contactFiltersReducer from '../features/contacts/contactFiltersSlice'
import interactionDraftsReducer from '../features/interactions/interactionDraftsSlice'
import { broadcastListener, identityCheckListener, orderingListener, sessionListener } from './sessionListener'

const rootReducer = combineReducers({
  [baseApi.reducerPath]: baseApi.reducer, // server state (cached API responses)
  auth: authReducer, // who is signed in
  contactFilters: contactFiltersReducer, // what the list is showing
  interactionDrafts: interactionDraftsReducer, // unsent or unconfirmed interaction notes
  contactAccess: contactAccessReducer, // contacts the server said this user can no longer see
})

export type RootState = ReturnType<typeof rootReducer>

// A factory rather than a singleton so every test gets a clean store.
export function makeStore(preloadedState?: Partial<RootState>) {
  return configureStore({
    reducer: rootReducer,
    preloadedState,
    middleware: (getDefault) =>
      getDefault()
        .prepend(sessionListener.middleware, broadcastListener.middleware, identityCheckListener.middleware, orderingListener.middleware)
        .concat(baseApi.middleware),
  })
}

export type AppStore = ReturnType<typeof makeStore>
export type AppDispatch = AppStore['dispatch']
