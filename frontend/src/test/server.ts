import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'

export const API = 'http://api.test'
// Company suggestions are a side request of the contact form: none, unless a test says otherwise.
export const server = setupServer(http.get(`${API}/api/companies`, () => HttpResponse.json({ data: [] })))
