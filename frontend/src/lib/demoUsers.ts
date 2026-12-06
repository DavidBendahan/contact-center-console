/** The demo's people: one team lead and five agents, as in the seed data. Password: "password". */
export const DEMO_USERS: { id: number; name: string; email: string; role: 'team_lead' | 'agent' }[] = [
  { id: 1, name: 'Tamar Levi', email: 'lead@example.com', role: 'team_lead' },
  { id: 2, name: 'Noa Cohen', email: 'agent@example.com', role: 'agent' },
  { id: 3, name: 'Yossi Mizrahi', email: 'agent2@example.com', role: 'agent' },
  { id: 4, name: 'Dana Peretz', email: 'agent3@example.com', role: 'agent' },
  { id: 5, name: 'Omer Biton', email: 'agent4@example.com', role: 'agent' },
  { id: 6, name: 'Shira Avraham', email: 'agent5@example.com', role: 'agent' },
]

/** sessionStorage key: the demo user to sign in as next (set by "switch user"). */
export const SWITCH_TO_KEY = 'ccc-switch-to'
