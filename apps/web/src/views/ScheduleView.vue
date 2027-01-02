<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import DayAgenda from '../components/DayAgenda.vue';
import DayTimeline from '../components/DayTimeline.vue';
import Icon from '../components/AppIcon.vue';
import { clock, isOverdue } from '../api';
import JobDrawer from '../components/JobDrawer.vue';
import NewJobDialog from '../components/NewJobDialog.vue';
import { localDay, shiftDay, useSchedule } from '../stores/schedule';

const s = useSchedule();
const route = useRoute();
const router = useRouter();
const creating = ref(false);

// The day and the open job live in the address, so a link opens the same view.
if (typeof route.query.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(route.query.day)) s.day = route.query.day;
onMounted(async () => {
  await s.load();
  if (typeof route.query.job === 'string') await s.select(route.query.job);
});
watch(() => s.day, () => {
  void s.load();
  void s.select(null);
  void router.replace({ query: s.day === localDay() ? {} : { day: s.day } });
});

const title = computed(() => new Date(`${s.day}T12:00:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
const counts = computed(() => {
  const live = s.jobs.filter((j) => j.status !== 'cancelled');
  const open = live.filter((j) => j.status !== 'done');
  return {
    total: live.length,
    done: live.length - open.length,
    unassigned: open.filter((j) => !j.technician).length,
    overdue: open.filter((j) => isOverdue(j)).length,
    urgent: open.filter((j) => j.priority === 'urgent').length,
    hours: live.reduce((n, j) => n + j.durationMinutes, 0) / 60,
  };
});
const at = (fn: () => Promise<unknown>) => void fn();

// Phones get the day as a list; the board needs room for its hours.
const phone = ref(false);
const mq = matchMedia('(max-width: 760px)');
const onMq = () => (phone.value = mq.matches);
const refresh = () => void s.load(true);
onMounted(() => { onMq(); mq.addEventListener('change', onMq); addEventListener('fieldbook:live', refresh); });
onBeforeUnmount(() => { mq.removeEventListener('change', onMq); removeEventListener('fieldbook:live', refresh); });

// A drag on the board moves the job, then offers to put it back.
const moved = ref<{ text: string; undo: () => void } | null>(null);
let movedTimer: ReturnType<typeof setTimeout> | undefined;
async function dropped(id: string, technicianId: string | null, start: string) {
  const job = s.jobs.find((j) => j.id === id);
  if (!job) return;
  const before = { tech: job.technician?.id ?? null, start: job.scheduledStart };
  if (before.tech === technicianId && new Date(before.start).getTime() === new Date(start).getTime()) return;
  const err = await s.moveTo(job, technicianId, start);
  if (err) return;
  const who = technicianId ? s.technicians.find((t) => t.id === technicianId)?.name : 'Unassigned';
  clearTimeout(movedTimer);
  moved.value = {
    text: `${job.title} moved to ${clock(start)}, ${who}`,
    undo: () => { const now = s.jobs.find((j) => j.id === id); moved.value = null; if (now) void s.moveTo(now, before.tech, before.start); },
  };
  movedTimer = setTimeout(() => (moved.value = null), 7000);
}
</script>

<template>
  <section>
    <div class="toolbar">
      <div class="day">
        <div class="stepper">
          <button type="button" aria-label="Previous day" @click="s.day = shiftDay(s.day, -1)"><Icon n="chevron-left" :size="16" /></button>
          <button type="button" class="today" :class="{ on: s.day === localDay() }" @click="s.day = localDay()">Today</button>
          <button type="button" aria-label="Next day" @click="s.day = shiftDay(s.day, 1)"><Icon n="chevron-right" :size="16" /></button>
        </div>
        <h1>{{ title }}</h1>
        <input v-model="s.day" type="date" aria-label="Day" />
      </div>
      <button type="button" class="primary new" @click="creating = true"><Icon n="plus" :size="16" />New job</button>
    </div>

    <div class="kpis" role="group" aria-label="The day in numbers" tabindex="0">
      <div class="kpi"><span>Jobs</span><b>{{ counts.total }}</b><small>{{ counts.done }} done</small></div>
      <div class="kpi"><span>Hours booked</span><b>{{ counts.hours.toFixed(1).replace('.0', '') }}</b><small>across {{ s.technicians.length }} technicians</small></div>
      <div class="kpi" :class="{ warn: counts.unassigned }"><span>Unassigned</span><b>{{ counts.unassigned }}</b><small>{{ counts.unassigned ? (phone ? 'open one to assign it' : 'drag onto a technician') : 'everyone has a job' }}</small></div>
      <div class="kpi" :class="{ bad: counts.urgent }"><span>Urgent</span><b>{{ counts.urgent }}</b><small>still open</small></div>
      <div class="kpi" :class="{ bad: counts.overdue }"><span>Overdue</span><b>{{ counts.overdue }}</b><small>past their end time</small></div>
    </div>

    <p v-if="s.error" class="error banner" role="alert">{{ s.error }} <button type="button" class="ghost" @click="s.error = ''">Dismiss</button></p>

    <div v-if="s.loading && !s.jobs.length" class="skeleton" aria-label="Loading the day"><i v-for="n in 5" :key="n" /></div>
    <DayAgenda v-else-if="phone" :lanes="s.columns" :selected-id="s.selectedId" @select="(id) => s.select(id)" />
    <template v-else>
      <DayTimeline :day="s.day" :lanes="s.columns" :selected-id="s.selectedId" @select="(id) => s.select(id)" @drop="dropped" />
      <div class="legend">
        <span class="lg scheduled">Scheduled</span><span class="lg en_route">On the way</span><span class="lg in_progress">In progress</span>
        <span class="lg done">Done</span><span class="lg overdue">Overdue</span><span class="lg urgent">Urgent</span>
        <span class="hint"><Icon n="move" :size="14" />Drag a scheduled job to another time or technician; click any job to open it.</span>
      </div>
    </template>

    <div v-if="moved" class="toast" role="status">
      <Icon n="circle-check" :size="17" /><span>{{ moved.text }}</span><button type="button" @click="moved.undo()">Undo</button>
    </div>

    <JobDrawer
      v-if="s.selected"
      :job="s.selected"
      :events="s.events"
      :availability="s.availability"
      @close="s.select(null)"
      @status="(st) => at(() => s.setStatus(s.selected!, st))"
      @assign="(t) => at(() => s.assign(s.selected!, t))"
      @move="(start, d) => at(() => s.reschedule(s.selected!, start, d))"
      @details="(d) => at(() => s.saveDetails(s.selected!, d))"
      @note="(t) => at(() => s.addNote(s.selected!, t))"
    />
    <NewJobDialog v-if="creating" :day="s.day" :submit="s.create" :availability="(st, d) => s.availability(st, d)" @close="creating = false" />
  </section>
</template>

<style scoped>
.toolbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
.day { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.stepper { display: inline-flex; border: 1px solid var(--line); border-radius: 10px; background: var(--panel); overflow: hidden; }
.stepper button { border: 0; border-radius: 0; padding: 7px 10px; display: grid; place-items: center; }
.stepper button + button { border-left: 1px solid var(--line); }
.stepper .today { font-weight: 600; font-size: 14px; } .stepper .today.on { color: var(--brand); }
.day h1 { font-size: 22px; margin: 0 4px; letter-spacing: -.01em; }
.day input { color: var(--muted); }
.new { display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; }
.kpis { display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; margin-bottom: 16px; }
.kpi { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 10px 14px; display: grid; gap: 1px; }
.kpi span { color: var(--muted); font-size: 12.5px; font-weight: 500; }
.kpi b { font-size: 24px; font-variant-numeric: tabular-nums; letter-spacing: -.01em; }
.kpi small { color: var(--muted); font-size: 12px; }
.kpi.warn b { color: var(--warn); } .kpi.bad b { color: var(--err); }
.banner { background: #fff1f3; border: 1px solid #fecdd6; border-radius: 10px; padding: 8px 12px; display: flex; justify-content: space-between; align-items: center; }
.legend { display: flex; gap: 14px; flex-wrap: wrap; align-items: center; margin-top: 10px; font-size: 12.5px; color: #475467; }
.lg::before { content: ''; display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; vertical-align: -1px; background: #2563eb; }
.lg.en_route::before { background: #7a5af8; } .lg.in_progress::before { background: #f79009; } .lg.done::before { background: #12805c; }
.lg.overdue::before { background: #d92d20; } .lg.urgent::before { background: #d92d20; border-radius: 50%; width: 8px; height: 8px; }
.hint { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; color: var(--muted); }
.skeleton { display: grid; gap: 10px; } .skeleton i { height: 64px; border-radius: 12px; background: linear-gradient(90deg, #e9edf3, #f5f7fa, #e9edf3); background-size: 200% 100%; animation: sk 1.2s infinite; }
@keyframes sk { to { background-position: -200% 0; } }
.toast { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); z-index: 40; display: flex; align-items: center; gap: 10px; background: #0f172a; color: #e2e8f0;
  padding: 10px 10px 10px 14px; border-radius: 12px; box-shadow: 0 12px 30px rgb(15 23 42 / 30%); font-size: 14px; animation: rise .18s ease-out; max-width: calc(100vw - 24px); }
.toast .ic { color: #34d399; }
.toast button { background: transparent; color: #93b4ff; border-color: #334155; font-weight: 600; padding: 4px 10px; }
@keyframes rise { from { opacity: 0; transform: translate(-50%, 8px); } }
@media (prefers-reduced-motion: reduce) { .toast, .skeleton i { animation: none; } }
@media (max-width: 1000px) { .kpis { grid-template-columns: repeat(3, 1fr); } }
@media (max-width: 760px) {
  .toolbar { display: grid; grid-template-columns: 1fr auto; align-items: center; }
  .day { display: contents; }
  .day h1 { grid-column: 1 / -1; order: -1; font-size: 19px; margin: 0; } .day input { display: none; }
  .stepper { justify-self: start; }
  .new { padding: 7px 11px; }
  .kpis { display: flex; overflow-x: auto; scrollbar-width: none; margin: 0 -12px 14px; padding: 0 12px; }
  .kpi { flex: none; min-width: 132px; } .kpi b { font-size: 20px; }
  .toast { left: 12px; right: 12px; transform: none; animation: none; }
}
</style>
