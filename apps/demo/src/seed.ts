// Demo data: two weeks at a heating company (last week done, this week in
// progress, next week booked), plus a second company whose jobs must never
// show up (row-level security keeps them apart).
import { hashToken } from '../../api/src/auth.js';
import { withTenant, type Db } from './db.js';

export const DEMO_TOKEN = 'fb_demo_northwind_dispatcher_2026';
const DISPATCHER = 'Dispatch desk';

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
  ['Kirkgate Market Traders', 'Kirkgate, Leeds'],
  ['Mrs. Novak', '41 Otley Road, Far Headingley'],
  ['Chapel Allerton Library', 'Harrogate Road, Chapel Allerton'],
  ['Mr. Adeyemi', '8 Beech Grove, Meanwood'],
  ['The Corn Exchange Florist', 'Call Lane, Leeds'],
  ['Mrs. Hartley', '22 Station Road, Horsforth'],
  ['Roundhay Veterinary Clinic', 'Street Lane, Roundhay'],
  ['Mr. and Mrs. Lindqvist', '5 Park Avenue, Roundhay'],
  ['Hyde Park Bike Co-op', 'Brudenell Road, Hyde Park'],
  ['Mrs. Okafor', '63 Kirkstall Lane, Kirkstall'],
  ['Wharf Street Studios', '30 Wharf Street, Leeds'],
  ['Mr. Brennan', '14 Moor Road, Headingley'],
  ['Pudsey Community Centre', 'Market Place, Pudsey'],
  ['Mrs. Sato', '2 Cliff Road, Woodhouse'],
] as const;

// [customer, technician (-1 = unassigned), start hour, minutes, title, notes, status, overdue, urgent]
type Plan = [number, number, number, number, string, string, string, boolean, boolean?];
const TODAY: Plan[] = [
  [0, 0, 8, 90, 'Annual boiler service', 'Side door, ask for Sam', 'done', false],
  [2, 0, 10, 60, 'No hot water', 'Elderly customer, call 10 min before', 'in_progress', true, true],
  [5, 0, 13, 120, 'Boiler pressure keeps dropping', '', 'scheduled', false],
  [3, 1, 8.5, 180, 'Heat pump commissioning', 'Sign in at reception', 'en_route', false],
  [8, 1, 13, 90, 'Heat pump error E04', 'Unit on the roof, ladder on site', 'scheduled', false, true],
  [1, 2, 9, 60, 'Radiator not heating (meeting room)', '', 'done', false],
  [4, 2, 11, 120, 'Replace three radiator valves', 'Flat 6B, concierge has keys', 'scheduled', false],
  [9, 2, 15, 60, 'Thermostat upgrade', 'Customer bought a smart thermostat', 'scheduled', false],
  [6, 3, 9.5, 90, 'Fuse board check before heat pump install', '', 'scheduled', false],
  [7, 3, 14, 60, 'Water heater tripping the breaker', 'Cafe closes at 5', 'scheduled', false],
  [0, -1, 15.5, 60, 'Gas safety certificate', 'Landlord request', 'scheduled', false],
  [3, -1, 16, 45, 'Leaking radiator in classroom 4', 'After school only', 'scheduled', false, true],
];

// Routine work spread over the other days, so the reports and customer
// histories have something to show.
const ROUTINE = [
  ['Annual boiler service', 90, 0],
  ['Heat pump yearly service', 60, 1],
  ['Bleed and balance radiators', 60, 2],
  ['Check smart thermostat wiring', 60, 3],
  ['Boiler swap', 180, 0],
  ['Heat pump filter clean', 45, 1],
  ['Replace radiator valve', 60, 2],
  ['Install outdoor sensor', 90, 3],
] as const;

const NOTES = [
  'Customer happy, booked next year\u2019s service',
  'Parts ordered, follow-up needed',
  'Pressure topped up, keep an eye on it',
  'Left the old valve with the customer',
];

function at(dayOffset: number, hour: number): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + dayOffset);
  return new Date(d.getTime() + hour * 3600_000);
}

const weekday = (offset: number) => ![0, 6].includes(at(offset, 12).getDay());

async function company(db: Db, slug: string, name: string, token: string | null): Promise<string> {
  const { rows } = await db.query<{ id: string }>('INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id', [slug, name]);
  const id = rows[0]!.id;
  if (token) await db.query('INSERT INTO api_tokens (token_hash, tenant_id, label) VALUES ($1, $2, $3)', [hashToken(token), id, DISPATCHER]);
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

    const plans: [number, Plan][] = TODAY.map((p): [number, Plan] => [0, p]);
    let n = 0;
    for (let day = -9; day <= 9; day++) {
      if (day === 0 || !weekday(day)) continue;
      for (let t = 0; t < TECHS.length; t++) {
        // Two or three jobs a day each, with a gap for travel.
        const count = 2 + ((day + t + 20) % 2);
        let hour = 8 + ((t + day + 20) % 2) * 0.5;
        for (let k = 0; k < count; k++) {
          const [title, minutes] = ROUTINE[(n + t * 3 + k) % ROUTINE.length]!;
          const status = day < 0 ? (n % 13 === 5 ? 'cancelled' : 'done') : 'scheduled';
          plans.push([day, [(n * 7 + t * 3 + 2) % CUSTOMERS.length, t, hour, minutes, title, '', status, false, n % 11 === 3]]);
          hour += minutes / 60 + 0.5 + (k % 2) * 0.5;
          n++;
        }
      }
      if (day > 0 && day < 4) plans.push([day, [(n + 4) % CUSTOMERS.length, -1, 15, 60, 'Quote for a new boiler', 'Customer wants two options', 'scheduled', false]]);
    }

    let i = 0;
    // Today's jobs move with the clock, so the board tells the same story whenever it is opened: finished jobs
    // are done, the current one is under way, the next is on the way. "No hot water" is the one running late,
    // and unassigned jobs wait for a technician whatever the time. The overdue flag is what the job's workflow
    // would have set by now: open an hour past the planned end.
    const nowH = (Date.now() - at(0, 0).getTime()) / 3600_000;
    const live = (t: number, hour: number, minutes: number, title: string, planned: string): string => {
      if (t < 0) return 'scheduled';
      const end = hour + minutes / 60;
      if (title === 'No hot water') return nowH >= hour ? 'in_progress' : nowH >= hour - 0.5 ? 'en_route' : 'scheduled';
      if (nowH >= end) return planned === 'cancelled' ? 'cancelled' : 'done';
      if (nowH >= hour) return 'in_progress';
      if (nowH >= hour - 0.5) return 'en_route';
      return 'scheduled';
    };
    for (const [day, [c, t, hour, minutes, title, notes, planned, , urgent]] of plans) {
      const status = day === 0 ? live(t, hour, minutes, title, planned) : planned;
      const overdue = day === 0 && !['done', 'cancelled'].includes(status) && nowH > hour + minutes / 60 + 1;
      const start = at(day, hour);
      // Booked as "scheduled", then moved through each step, so the history
      // trigger writes what a real day would have written.
      await tx.query("SELECT set_config('app.actor', $1, true)", [DISPATCHER]);
      const { rows } = await tx.query<{ id: string; version: number }>(
        `INSERT INTO jobs (tenant_id, customer_id, technician_id, title, notes, scheduled_start, scheduled_end, priority)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, version`,
        [tenant, customers[c], t < 0 ? null : techs[t], title, notes, start, new Date(start.getTime() + minutes * 60_000), urgent ? 'urgent' : 'normal'],
      );
      const id = rows[0]!.id;
      const steps = { en_route: ['en_route'], in_progress: ['en_route', 'in_progress'], done: ['en_route', 'in_progress', 'done'], cancelled: ['cancelled'] }[status] ?? [];
      // Technicians report their own progress; the office cancels; the overdue check has no name.
      if (status !== 'cancelled' && t >= 0) await tx.query("SELECT set_config('app.actor', $1, true)", [TECHS[t]![0]]);
      for (const s of steps) await tx.query('UPDATE jobs SET status = $2 WHERE id = $1', [id, s]);
      if (status === 'done' && i % 3 === 0) {
        await tx.query("INSERT INTO job_events (tenant_id, job_id, kind, message) VALUES ($1, $2, 'note', $3)", [tenant, id, NOTES[i % NOTES.length]]);
      }
      await tx.query("SELECT set_config('app.actor', '', true)");
      if (overdue) await tx.query('UPDATE jobs SET overdue = true WHERE id = $1', [id]);
      i++;
    }
  });

  // History timestamps as they would have happened: booked a few days ahead,
  // on the way half an hour before, started and finished on time. Run as the
  // database owner, because the app role may only add history, never edit it.
  await db.query(`
    UPDATE job_events e SET created_at = CASE
        WHEN e.message = 'Job booked' THEN j.scheduled_start - interval '3 days' - (abs(hashtext(j.id::text)) % 300) * interval '1 minute'
        WHEN e.kind = 'assigned' THEN j.scheduled_start - interval '3 days' + interval '4 minutes' - (abs(hashtext(j.id::text)) % 300) * interval '1 minute'
        WHEN e.message = 'Technician on the way' THEN j.scheduled_start - interval '25 minutes'
        WHEN e.message = 'Work started' THEN j.scheduled_start + interval '3 minutes'
        WHEN e.message = 'Job finished' THEN j.scheduled_end - interval '6 minutes'
        WHEN e.message = 'Job cancelled' THEN j.scheduled_start - interval '1 day'
        WHEN e.kind = 'note' THEN j.scheduled_end - interval '4 minutes'
        ELSE e.created_at END
      FROM jobs j WHERE j.id = e.job_id`);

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
