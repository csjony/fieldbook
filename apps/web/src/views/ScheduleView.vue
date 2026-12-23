<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import DayTimeline from '../components/DayTimeline.vue';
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
    overdue: open.filter((j) => j.overdue).length,
    urgent: open.filter((j) => j.priority === 'urgent').length,
    hours: live.reduce((n, j) => n + j.durationMinutes, 0) / 60,
  };
});
const at = (fn: () => Promise<unknown>) => void fn();
</script>

<template>
  <section>
    <div class="toolbar">
      <div class="day">
        <button type="button" aria-label="Previous day" @click="s.day = shiftDay(s.day, -1)">‹</button>
        <button type="button" @click="s.day = localDay()">Today</button>
        <button type="button" aria-label="Next day" @click="s.day = shiftDay(s.day, 1)">›</button>
        <h1>{{ title }}</h1>
        <input v-model="s.day" type="date" aria-label="Day" />
      </div>
      <button type="button" class="primary" @click="creating = true">+ New job</button>
    </div>

    <div class="kpis">
      <div class="kpi"><b>{{ counts.total }}</b><span>jobs</span></div>
      <div class="kpi"><b>{{ counts.done }}</b><span>done</span></div>
      <div class="kpi"><b>{{ counts.hours.toFixed(1).replace('.0', '') }}</b><span>hours booked</span></div>
      <div class="kpi" :class="{ warn: counts.unassigned }"><b>{{ counts.unassigned }}</b><span>unassigned</span></div>
      <div class="kpi" :class="{ bad: counts.urgent }"><b>{{ counts.urgent }}</b><span>urgent</span></div>
      <div class="kpi" :class="{ bad: counts.overdue }"><b>{{ counts.overdue }}</b><span>overdue</span></div>
      <span v-if="s.loading" class="muted">Loading…</span>
    </div>

    <p v-if="s.error" class="error banner" role="alert">{{ s.error }} <button type="button" class="ghost" @click="s.error = ''">Dismiss</button></p>

    <DayTimeline :day="s.day" :lanes="s.columns" :selected-id="s.selectedId" @select="(id) => s.select(id)" />
    <div class="legend">
      <span class="lg scheduled">Scheduled</span><span class="lg en_route">On the way</span><span class="lg in_progress">In progress</span>
      <span class="lg done">Done</span><span class="lg overdue">Overdue</span><span class="lg urgent">Urgent</span>
      <span class="muted">Click a job to assign, move or add a note.</span>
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
.toolbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
.day { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.day h1 { font-size: 21px; margin: 0 10px; }
.kpis { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-bottom: 14px; }
.kpi { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 8px 14px; display: flex; gap: 6px; align-items: baseline; }
.kpi b { font-size: 19px; font-variant-numeric: tabular-nums; } .kpi span { color: var(--muted); font-size: 13px; }
.kpi.warn b { color: var(--warn); } .kpi.bad b { color: var(--err); }
.muted { color: var(--muted); font-size: 13px; }
.banner { background: #fff1f3; border: 1px solid #fecdd6; border-radius: 10px; padding: 8px 12px; display: flex; justify-content: space-between; align-items: center; }
.legend { display: flex; gap: 14px; flex-wrap: wrap; align-items: center; margin-top: 10px; font-size: 12.5px; color: #475467; }
.lg::before { content: ''; display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; vertical-align: -1px; background: #2f6fe4; }
.lg.en_route::before { background: #7a5af8; } .lg.in_progress::before { background: #f79009; } .lg.done::before { background: #12805c; }
.lg.overdue::before { background: #d92d20; } .lg.urgent::before { background: #d92d20; border-radius: 50%; width: 8px; height: 8px; }
</style>
