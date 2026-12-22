<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import JobCard from '../components/JobCard.vue';
import NewJobDialog from '../components/NewJobDialog.vue';
import { localDay, shiftDay, useSchedule } from '../stores/schedule';

const s = useSchedule();
const creating = ref(false);
onMounted(() => s.load());
watch(() => s.day, () => s.load());

const title = computed(() => new Date(`${s.day}T12:00:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
const counts = computed(() => {
  const open = s.jobs.filter((j) => j.status !== 'done' && j.status !== 'cancelled');
  return { total: s.jobs.length, open: open.length, unassigned: open.filter((j) => !j.technician).length, overdue: open.filter((j) => j.overdue).length };
});
const initials = (name: string) => name.split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase();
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
      <button type="button" class="primary" @click="creating = true">New job</button>
    </div>
    <div class="summary">
      <span><b>{{ counts.total }}</b> jobs</span>
      <span><b>{{ counts.open }}</b> open</span>
      <span :class="{ warn: counts.unassigned }"><b>{{ counts.unassigned }}</b> unassigned</span>
      <span :class="{ bad: counts.overdue }"><b>{{ counts.overdue }}</b> overdue</span>
      <span v-if="s.loading" class="muted">Loading…</span>
    </div>
    <p v-if="s.error" class="error banner" role="alert">{{ s.error }} <button type="button" class="ghost" @click="s.error = ''">Dismiss</button></p>
    <div class="board">
      <div v-for="col in s.columns" :key="col.technician?.id ?? 'none'" class="column" :class="{ unassigned: !col.technician }">
        <h2>
          <span class="avatar">{{ col.technician ? initials(col.technician.name) : '?' }}</span>
          {{ col.technician?.name ?? 'Unassigned' }} <small>{{ col.jobs.length }}</small>
        </h2>
        <JobCard
          v-for="job in col.jobs"
          :key="job.id"
          :job="job"
          :technicians="s.technicians"
          @status="(st) => s.setStatus(job, st)"
          @assign="(t) => s.assign(job, t)"
        />
        <p v-if="col.jobs.length === 0" class="empty">No jobs</p>
      </div>
    </div>
    <NewJobDialog v-if="creating" :day="s.day" :technicians="s.technicians" :submit="s.create" @close="creating = false" />
  </section>
</template>

<style scoped>
.toolbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 10px; }
.day { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.day h1 { font-size: 20px; margin: 0 10px; }
.summary { display: flex; gap: 18px; color: var(--muted); font-size: 14px; margin-bottom: 14px; }
.summary b { color: var(--text); }
.summary .warn b { color: var(--warn); }
.summary .bad b { color: var(--err); }
.muted { color: var(--muted); }
.banner { background: #fff1f3; border: 1px solid #fecdd6; border-radius: 10px; padding: 8px 12px; display: flex; justify-content: space-between; align-items: center; }
.board { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(260px, 1fr); gap: 14px; overflow-x: auto; padding-bottom: 8px; }
.column { background: #eef1f6; border-radius: 12px; padding: 10px; min-height: 200px; }
.column.unassigned { background: #fdf6ec; }
.column h2 { font-size: 15px; margin: 2px 2px 10px; display: flex; align-items: center; gap: 8px; }
.column h2 small { margin-left: auto; color: var(--muted); font-weight: 500; }
.avatar { width: 28px; height: 28px; border-radius: 50%; background: var(--brand); color: #fff; display: inline-grid; place-items: center; font-size: 12px; }
.unassigned .avatar { background: #f79009; }
.empty { color: #98a2b3; font-size: 14px; text-align: center; margin-top: 30px; }
</style>
