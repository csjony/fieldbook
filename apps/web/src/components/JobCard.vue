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
.card { border: 1px solid var(--line, #e3e7ef); border-left: 4px solid #2f6fe4; border-radius: 10px; padding: 10px 12px; margin-bottom: 10px; background: #fff; box-shadow: 0 1px 2px rgb(16 24 40 / 5%); }
.card header { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
.card.en_route { border-left-color: #7a5af8; }
.card.in_progress { border-left-color: #f79009; }
.card.done { border-left-color: #12805c; opacity: 0.7; }
.card.cancelled { border-left-color: #98a2b3; opacity: 0.5; text-decoration: line-through; }
.card.overdue { border-color: #fda29b; border-left-color: #d92d20; background: #fffbfa; }
.status { font-size: 11.5px; text-transform: capitalize; color: #475467; background: #f2f4f7; border-radius: 999px; padding: 1px 8px; white-space: nowrap; }
.when { margin: 6px 0 2px; font-size: 14px; font-weight: 600; color: #101828; }
.where { margin: 2px 0; font-size: 13.5px; color: #475467; }
.flag { color: #b42318; font-size: 13px; margin: 6px 0 2px; font-weight: 500; }
footer { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
footer select { flex: 1; min-width: 120px; font-size: 13px; padding: 5px 8px; }
footer button { font-size: 13px; padding: 5px 10px; }
</style>
