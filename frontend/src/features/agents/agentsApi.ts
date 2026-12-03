import { baseApi } from '../../api/baseApi'
import type { AgentSummary, Envelope } from '../../api/types'

export const agentsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    listAgents: build.query<AgentSummary[], void>({
      query: () => '/api/agents',
      transformResponse: (response: Envelope<AgentSummary[]>) => response.data,
      providesTags: ['Agents'],
      // The agent directory changes rarely; keep it for the whole session.
      keepUnusedDataFor: 600,
    }),
  }),
})

export const { useListAgentsQuery } = agentsApi
