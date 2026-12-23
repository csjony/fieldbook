<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { gql, initials, message, type Technician } from '../api';

interface Load { technician: Technician; jobs: number; done: number; bookedMinutes: number }
interface Report { jobs: number; done: number; cancelled: number; open: number; overdue: number; urgent: number; unassigned: number; bookedMinutes: number; technicians: Load[] }

const periods = [
  { key: 'this', label: 'This week' },
  { key: 'last', label: 'Last week' },
  { key: 'next', label: 'Next week' },
] as const;
const period = ref<(typeof periods)[number]['key']>('this');
const report = ref<Report | null>(null);
const error = ref('');

/** Monday 00:00 to the next Monday, in the browser's time zone. */
const range = computed(() => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + (period.value === 'last' ? -7 : period.value === 'next' ? 7 : 0));
  const to = new Date(d);
  to.setDate(to.getDate() + 7);
  return { from: d, to };
});
const label = computed(() => {
  const f = (d: Date) => d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  const end = new Date(range.value.to.getTime() - 1);
  return `${f(range.value.from)} to ${f(end)}`;
});

watch(
  range,
  async (r) => {
    error.value = '';
    try {
      report.value = (
        await gql<{ report: Report }>(
          `query($f: DateTime!, $t: DateTime!) { report(from: $f, to: $t) {
            jobs done cancelled open overdue urgent unassigned bookedMinutes technicians { technician { id name skills } jobs done bookedMinutes } } }`,
          { f: r.from.toISOString(), t: r.to.toISOString() },
        )
      ).report;
    } catch (e) {
      error.value = message(e, 'Could not load the report');
    }
  },
  { immediate: true },
);

// A working week is five eight-hour days per technician.
const CAPACITY = 5 * 8 * 60;
const hours = (m: number) => (m / 60).toFixed(1).replace('.0', '');
const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);
const completion = computed(() => (report.value ? pct(report.value.done, report.value.jobs - report.value.cancelled) : 0));
const team = computed(() => {
  const r = report.value;
  if (!r) return 0;
  return pct(r.technicians.reduce((n, t) => n + t.bookedMinutes, 0), CAPACITY * Math.max(1, r.technicians.length));
});
</script>

<template>
  <section class="reports">
    <div class="head">
      <div>
        <h1>Reports</h1>
        <p class="muted">{{ label }}: jobs that start in the week, and how full each technician's week is.</p>
      </div>
      <div class="seg" role="tablist">
        <button v-for="p in periods" :key="p.key" type="button" role="tab" :aria-selected="period === p.key" :class="{ on: period === p.key }" @click="period = p.key">
          {{ p.label }}
        </button>
      </div>
    </div>
    <p v-if="error" class="error">{{ error }}</p>

    <template v-if="report">
      <div class="tiles">
        <div class="tile"><span>Jobs</span><b>{{ report.jobs - report.cancelled }}</b><small>{{ report.cancelled }} cancelled</small></div>
        <div class="tile"><span>Finished</span><b class="good">{{ completion }}%</b><small>{{ report.done }} done, {{ report.open }} still open</small></div>
        <div class="tile"><span>Booked time</span><b>{{ hours(report.bookedMinutes) }} h</b><small>team {{ team }}% full</small></div>
        <div class="tile"><span>Needs attention</span><b :class="{ bad: report.overdue + report.unassigned }">{{ report.overdue + report.unassigned }}</b><small>{{ report.overdue }} overdue, {{ report.unassigned }} unassigned</small></div>
      </div>

      <div class="card">
        <h2>Technician load</h2>
        <div v-for="t in report.technicians" :key="t.technician.id" class="load" :data-testid="`load-${t.technician.name}`">
          <span class="who"><span class="avatar">{{ initials(t.technician.name) }}</span><span><strong>{{ t.technician.name }}</strong><small>{{ t.technician.skills?.join(', ') }}</small></span></span>
          <span class="bar"><span :style="{ width: `${Math.min(100, pct(t.bookedMinutes, CAPACITY))}%` }" :class="{ high: pct(t.bookedMinutes, CAPACITY) > 85 }" /></span>
          <span class="num"><b>{{ pct(t.bookedMinutes, CAPACITY) }}%</b><small>{{ hours(t.bookedMinutes) }} h · {{ t.done }}/{{ t.jobs }} done</small></span>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
h1 { margin: 0 0 4px; font-size: 22px; } .muted { color: var(--muted); margin: 0; }
.seg { display: flex; background: #eceff5; border-radius: 10px; padding: 3px; }
.seg button { border: 0; background: none; padding: 6px 12px; border-radius: 8px; color: #475467; }
.seg button.on { background: #fff; color: var(--text); box-shadow: 0 1px 3px rgb(16 24 40 / 10%); font-weight: 600; }
.tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 16px; }
.tile { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 14px 16px; display: grid; gap: 2px; }
.tile span { color: var(--muted); font-size: 13px; } .tile b { font-size: 28px; font-variant-numeric: tabular-nums; } .tile small { color: var(--muted); }
.good { color: var(--ok); } .bad { color: var(--err); }
.card { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 18px 20px; }
.card h2 { font-size: 16px; margin: 0 0 12px; }
.load { display: grid; grid-template-columns: 240px 1fr 150px; gap: 14px; align-items: center; padding: 10px 0; border-top: 1px solid var(--line); }
.who { display: flex; gap: 10px; align-items: center; } .who strong { display: block; font-size: 14px; } .who small { color: var(--muted); font-size: 12px; }
.avatar { flex: none; width: 32px; height: 32px; border-radius: 50%; background: var(--brand); color: #fff; display: grid; place-items: center; font-size: 12px; font-weight: 700; }
.bar { height: 12px; background: #eef1f6; border-radius: 999px; overflow: hidden; }
.bar span { display: block; height: 100%; background: linear-gradient(90deg, #6d9cff, var(--brand)); border-radius: 999px; }
.bar span.high { background: linear-gradient(90deg, #fdb022, #f79009); }
.num { display: grid; text-align: right; } .num b { font-variant-numeric: tabular-nums; } .num small { color: var(--muted); font-size: 12px; }
@media (max-width: 860px) { .tiles { grid-template-columns: 1fr 1fr; } .load { grid-template-columns: 1fr; } .num { text-align: left; } }
</style>
