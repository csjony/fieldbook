// Demo data: one dispatcher's day at a heating company, plus a second company
// whose jobs must never show up (row-level security keeps them apart).
import { hashToken } from '../../api/src/auth.js';
import { withTenant, type Db } from './db.js';

export const DEMO_TOKEN = 'fb_demo_northwind_dispatcher_2026';

const TECHS = [
  ['Ana Ortiz', ['boilers', 'gas']],
  ['Ben Kowalski', ['heat pumps']],
  ['Chloe Martin', ['boilers', 'radiators']],
  ['Dev Patel', ['electrical', 'heat pumps']],
] as const;

const CUSTOMERS = [
  ['Greenway Bakery', '12 Mill Lane, Leeds'],
  ['Harper & Lowe Solicitors', '4 Park Row, Leeds'],
  ['Mrs. Ellis', '27 Ash Grove, Headingley'],
  ['St. Mary\u2019s Primary School', 'Church Street, Horsforth'],
  ['The Old Mill Apartments', 'Kirkstall Road, Leeds'],
  ['Riverside Dental', '9 Wharf Street, Leeds'],
  ['Mr. and Mrs. Osei', '3 Elm Close, Roundhay'],
  ['Brew Lab Coffee', '55 Call Lane, Leeds'],
  ['Northgate Gym', 'Unit 2, Northgate Retail Park'],
  ['Mr. Fischer', '18 Cardigan Road, Burley'],
] as const;

// [customer, technician (-1 = unassigned), start hour, minutes, title, notes, status, overdue]
type Plan = [number, number, number, number, string, string, string, boolean];
const TODAY: Plan[] = [
  [0, 0, 8, 90, 'Annual boiler service', 'Side door, ask for Sam', 'done', false],
  [2, 0, 10, 60, 'No hot water', 'Elderly customer, call 10 min before', 'in_progress', true],
  [5, 0, 13, 120, 'Boiler pressure keeps dropping', '', 'scheduled', false],
  [3, 1, 8.5, 180, 'Heat pump commissioning', 'Sign in at reception', 'en_route', false],
  [8, 1, 13, 90, 'Heat pump error E04', 'Unit on the roof, ladder on site', 'scheduled', false],
  [1, 2, 9, 60, 'Radiator not heating (meeting room)', '', 'done', false],
  [4, 2, 11, 120, 'Replace three radiator valves', 'Flat 6B, concierge has keys', 'scheduled', false],
  [9, 2, 15, 60, 'Thermostat upgrade', 'Customer bought a smart thermostat', 'scheduled', false],
  [6, 3, 9.5, 90, 'Fuse board check before heat pump install', '', 'scheduled', false],
  [7, 3, 14, 60, 'Water heater tripping the breaker', 'Cafe closes at 5', 'scheduled', false],
  [0, -1, 15.5, 60, 'Gas safety certificate', 'Landlord request', 'scheduled', false],
  [3, -1, 16, 45, 'Leaking radiator in classroom 4', 'After school only', 'scheduled', false],
];
const OTHER_DAYS: [number, Plan][] = [
  [-1, [4, 0, 9, 120, 'Boiler swap, flat 2A', '', 'done', false]],
  [-1, [8, 1, 11, 60, 'Heat pump yearly service', '', 'done', false]],
  [1, [2, 0, 9, 60, 'Follow-up: hot water check', '', 'scheduled', false]],
  [1, [9, 3, 10, 120, 'Install heat pump controller', '', 'scheduled', false]],
  [1, [5, -1, 14, 90, 'Annual service, dental chair room heater', '', 'scheduled', false]],
  [2, [7, 2, 8, 60, 'Descale water heater', 'Before opening', 'scheduled', false]],
];

function at(dayOffset: number, hour: number): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + dayOffset);
  return new Date(d.getTime() + hour * 3600_000);
}

async function company(db: Db, slug: string, name: string, token: string | null): Promise<string> {
  const { rows } = await db.query<{ id: string }>('INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id', [slug, name]);
  const id = rows[0]!.id;
  if (token) await db.query('INSERT INTO api_tokens (token_hash, tenant_id, label) VALUES ($1, $2, $3)', [hashToken(token), id, 'demo']);
  return id;
}

export async function seed(db: Db): Promise<void> {
  const tenant = await company(db, 'northwind-heating', 'Northwind Heating', DEMO_TOKEN);
  await withTenant(db, tenant, async (tx) => {
    const techs: string[] = [];
    for (const [name, skills] of TECHS) {
      techs.push((await tx.query<{ id: string }>('INSERT INTO technicians (tenant_id, name, skills) VALUES ($1, $2, $3) RETURNING id', [tenant, name, skills])).rows[0]!.id);
    }
    const customers: string[] = [];
    for (const [name, address] of CUSTOMERS) {
      customers.push((await tx.query<{ id: string }>('INSERT INTO customers (tenant_id, name, address) VALUES ($1, $2, $3) RETURNING id', [tenant, name, address])).rows[0]!.id);
    }
    const all: [number, Plan][] = [...TODAY.map((p): [number, Plan] => [0, p]), ...OTHER_DAYS];
    for (const [day, [c, t, hour, minutes, title, notes, status, overdue]] of all) {
      const start = at(day, hour);
      await tx.query(
        `INSERT INTO jobs (tenant_id, customer_id, technician_id, title, notes, status, scheduled_start, scheduled_end, overdue)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [tenant, customers[c], t < 0 ? null : techs[t], title, notes, status, start, new Date(start.getTime() + minutes * 60_000), overdue],
      );
    }
  });

  const other = await company(db, 'globex-plumbing', 'Globex Plumbing', null);
  await withTenant(db, other, async (tx) => {
    const tech = (await tx.query<{ id: string }>("INSERT INTO technicians (tenant_id, name) VALUES ($1, 'Other company tech') RETURNING id", [other])).rows[0]!.id;
    const cust = (await tx.query<{ id: string }>("INSERT INTO customers (tenant_id, name, address) VALUES ($1, 'Other company customer', 'Elsewhere') RETURNING id", [other])).rows[0]!.id;
    await tx.query(
      "INSERT INTO jobs (tenant_id, customer_id, technician_id, title, scheduled_start, scheduled_end) VALUES ($1, $2, $3, 'Another company''s job', $4, $5)",
      [other, cust, tech, at(0, 9), at(0, 10)],
    );
  });
}
