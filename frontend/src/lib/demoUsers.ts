/** The demo's people: one team lead and five agents, as in the seed data. Password: "password". */
export const DEMO_USERS: { name: string; email: string; role: 'team_lead' | 'agent' }[] = [
  { name: 'Tamar Levi', email: 'lead@example.com', role: 'team_lead' },
  { name: 'Noa Cohen', email: 'agent@example.com', role: 'agent' },
  { name: 'Yossi Mizrahi', email: 'agent2@example.com', role: 'agent' },
  { name: 'Dana Peretz', email: 'agent3@example.com', role: 'agent' },
  { name: 'Omer Biton', email: 'agent4@example.com', role: 'agent' },
  { name: 'Shira Avraham', email: 'agent5@example.com', role: 'agent' },
]

/** sessionStorage key: the demo user to sign in as next (set by "switch user"). */
export const SWITCH_TO_KEY = 'ccc-switch-to'
