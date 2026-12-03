import { describe, expect, it } from 'vitest'
import reducer, { initialFilters, nextPage, previousPage, sortChanged, statusChanged } from './contactFiltersSlice'

describe('contactFiltersSlice', () => {
  it('drops every keyset cursor when the sort or a filter changes, since old cursors no longer apply', () => {
    let state = reducer(initialFilters, nextPage('cursor-page-2'))
    state = reducer(state, nextPage('cursor-page-3'))
    expect(state.cursorStack).toEqual([null, 'cursor-page-2', 'cursor-page-3'])

    expect(reducer(state, previousPage()).cursorStack).toEqual([null, 'cursor-page-2'])
    expect(reducer(state, statusChanged('pending')).cursorStack).toEqual([null])
    expect(reducer(state, sortChanged({ sort: 'created_at', direction: 'asc' })).cursorStack).toEqual([null])
  })
})
