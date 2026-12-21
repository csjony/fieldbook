<script setup lang="ts">
import { computed } from 'vue';
import type { Job, JobStatus, Technician } from '../api';
import { NEXT_STATUS } from '../stores/schedule';

const props = defineProps<{ job: Job; technicians: Technician[] }>();
const emit = defineEmits<{ status: [JobStatus]; assign: [string | null] }>();

const time = computed(() => {
  const fmt = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${fmt(props.job.scheduledStart)} to ${fmt(props.job.scheduledEnd)}`;
});
const actions = computed(() => NEXT_STATUS[props.job.status] ?? []);
const canReassign = computed(() => props.job.status === 'scheduled');

function onAssign(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  emit('assign', v === '' ? null : v);
}
</script>

<template>
  <article class="card" :class="[job.status, { overdue: job.overdue }]" :data-testid="`job-${job.id}`">
    <header>
      <strong>{{ job.title }}</strong>
      <span class="status">{{ job.status.replace('_', ' ') }}</span>
    </header>
    <p class="when">{{ time }}</p>
    <p class="where">{{ job.customer.name }}, {{ job.customer.address }}</p>
    <p v-if="job.overdue" class="flag" role="status">Overdue: still open after its planned end</p>
    <footer>
      <select v-if="canReassign" :value="job.technician?.id ?? ''" aria-label="Technician" @change="onAssign">
        <option value="">Unassigned</option>
        <option v-for="t in technicians" :key="t.id" :value="t.id">{{ t.name }}</option>
      </select>
      <button v-for="a in actions" :key="a.to" type="button" @click="emit('status', a.to)">{{ a.label }}</button>
    </footer>
  </article>
</template>

<style scoped>
.card { border: 1px solid #d0d5dd; border-radius: 8px; padding: 10px 12px; margin-bottom: 8px; background: #fff; }
.card header { display: flex; justify-content: space-between; gap: 8px; }
.card.done { opacity: 0.6; }
.card.cancelled { opacity: 0.45; text-decoration: line-through; }
.card.overdue { border-color: #d92d20; }
.status { font-size: 12px; text-transform: capitalize; color: #475467; }
.when, .where { margin: 4px 0; font-size: 14px; color: #344054; }
.flag { color: #b42318; font-size: 13px; margin: 4px 0; }
footer { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
</style>
