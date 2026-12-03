import { combineReducers, configureStore } from '@reduxjs/toolkit'
import { baseApi } from '../api/baseApi'
import authReducer from '../features/auth/authSlice'
import contactFiltersReducer from '../features/contacts/contactFiltersSlice'

const rootReducer = combineReducers({
  [baseApi.reducerPath]: baseApi.reducer, // server state (cached API responses)
  auth: authReducer, // who is signed in
  contactFilters: contactFiltersReducer, // what the list is showing
})

export type RootState = ReturnType<typeof rootReducer>

// A factory rather than a singleton so every test gets a clean store.
export function makeStore(preloadedState?: Partial<RootState>) {
  return configureStore({
    reducer: rootReducer,
    preloadedState,
    middleware: (getDefault) => getDefault().concat(baseApi.middleware),
  })
}

export type AppStore = ReturnType<typeof makeStore>
export type AppDispatch = AppStore['dispatch']
