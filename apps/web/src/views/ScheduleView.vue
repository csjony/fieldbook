<script setup lang="ts">
import { onMounted, watch } from 'vue';
import JobCard from '../components/JobCard.vue';
import { useSchedule } from '../stores/schedule';

const s = useSchedule();
onMounted(() => s.load());
watch(() => s.day, () => s.load());
</script>

<template>
  <section>
    <div class="toolbar">
      <label>Day <input v-model="s.day" type="date" /></label>
      <span v-if="s.loading">Loading…</span>
    </div>
    <p v-if="s.error" class="error" role="alert">{{ s.error }}</p>
    <div class="board">
      <div v-for="col in s.columns" :key="col.technician?.id ?? 'none'" class="column">
        <h2>{{ col.technician?.name ?? 'Unassigned' }} <small>({{ col.jobs.length }})</small></h2>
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
  </section>
</template>

<style scoped>
.toolbar { display: flex; gap: 12px; align-items: center; margin-bottom: 12px; }
.board { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(240px, 1fr); gap: 12px; overflow-x: auto; }
.column h2 { font-size: 15px; margin: 0 0 8px; }
.empty { color: #98a2b3; font-size: 14px; }
.error { color: #b42318; }
</style>
