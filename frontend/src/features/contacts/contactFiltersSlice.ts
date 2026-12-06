import { createSelector, createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { RootState } from '../../app/store'
import type { ContactedFilter, ContactListParams, ContactSort, ContactStatus, SortDirection } from '../../api/types'

/**
 * UI state for the contacts list: what the agent has asked to see.
 *
 * Server data (the rows themselves) lives in the RTK Query cache, not here. This slice
 * only holds the inputs to that query, which is what makes "go to a contact and come
 * back" return to the same filters and the same page.
 *
 * Pagination is keyset-based. The server only hands out a `next_cursor`, so "previous"
 * is implemented by remembering the cursors we came through (`cursorStack`).
 * Any change to a filter or the sort order invalidates every cursor, so it resets the stack.
 */
export interface ContactFiltersState {
  search: string
  status: ContactStatus | ''
  agentId: number | 'unassigned' | ''
  sort: ContactSort
  direction: SortDirection
  archived: boolean
  contacted: ContactedFilter | ''
  cursorStack: (string | null)[]
}

export const initialFilters: ContactFiltersState = {
  search: '',
  status: '',
  agentId: '',
  sort: 'last_interaction_at',
  direction: 'desc',
  archived: false,
  contacted: '',
  cursorStack: [null],
}

/** The sort order is remembered per browser, like the theme (SORT_KEY is written by the list page). */
export const SORT_KEY = 'ccc-sort'
function savedSort(): Pick<ContactFiltersState, 'sort' | 'direction'> | null {
  try {
    const [sort, direction] = (localStorage.getItem(SORT_KEY) ?? '').split(':')
    if ((sort === 'last_interaction_at' || sort === 'created_at' || sort === 'status' || sort === 'name') && (direction === 'asc' || direction === 'desc')) return { sort, direction }
  } catch {
    // storage unavailable: use the default order
  }
  return null
}

const resetPaging = (state: ContactFiltersState) => {
  state.cursorStack = [null]
}

const contactFiltersSlice = createSlice({
  name: 'contactFilters',
  initialState: () => ({ ...initialFilters, ...savedSort() }),
  reducers: {
    searchChanged(state, action: PayloadAction<string>) {
      state.search = action.payload
      resetPaging(state)
    },
    statusChanged(state, action: PayloadAction<ContactStatus | ''>) {
      state.status = action.payload
      resetPaging(state)
    },
    agentChanged(state, action: PayloadAction<number | 'unassigned' | ''>) {
      state.agentId = action.payload
      resetPaging(state)
    },
    contactedChanged(state, action: PayloadAction<ContactedFilter | ''>) {
      state.contacted = action.payload
      resetPaging(state)
    },
    sortChanged(state, action: PayloadAction<{ sort: ContactSort; direction: SortDirection }>) {
      state.sort = action.payload.sort
      state.direction = action.payload.direction
      resetPaging(state)
    },
    archivedToggled(state, action: PayloadAction<boolean>) {
      state.archived = action.payload
      resetPaging(state)
    },
    nextPage(state, action: PayloadAction<string>) {
      state.cursorStack.push(action.payload)
    },
    previousPage(state) {
      if (state.cursorStack.length > 1) state.cursorStack.pop()
    },
    /** Back to the first page with the same filters (after the order may have changed). */
    filtersRefreshed(state) {
      resetPaging(state)
    },
    filtersReset() {
      return initialFilters
    },
  },
})

export const {
  searchChanged,
  statusChanged,
  contactedChanged,
  agentChanged,
  sortChanged,
  archivedToggled,
  nextPage,
  previousPage,
  filtersRefreshed,
  filtersReset,
} = contactFiltersSlice.actions

export default contactFiltersSlice.reducer

export const selectContactFilters = (state: RootState) => state.contactFilters

/** Memoised: the same filters give the same object, so components do not re-render for nothing. */
export const selectListParams = createSelector(
  [(state: RootState) => state.contactFilters],
  (f): ContactListParams => ({
    search: f.search.trim() || undefined,
    status: f.status || undefined,
    agent_id: f.agentId === '' ? undefined : f.agentId,
    sort: f.sort,
    direction: f.direction,
    archived: f.archived || undefined,
    contacted: f.contacted || undefined,
    cursor: f.cursorStack[f.cursorStack.length - 1],
    per_page: 25,
  }),
)

export const selectPageNumber = (state: RootState) => state.contactFilters.cursorStack.length
