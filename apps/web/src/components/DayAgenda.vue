<script setup lang="ts">
// The day as a list, for phones: one group per technician, each job a card with its time, customer and status.
import { clock, isOverdue, initials, STATUS_LABEL, type Job, type Technician } from '../api';
import Icon from './AppIcon.vue';

defineProps<{ lanes: { technician: Technician | null; jobs: Job[] }[]; selectedId: string | null }>();
const emit = defineEmits<{ select: [string] }>();
</script>

<template>
  <div class="agenda">
    <section v-for="l in lanes" :key="l.technician?.id ?? 'none'" class="group" :class="{ unassigned: !l.technician }">
      <h2>
        <span class="avatar">{{ l.technician ? initials(l.technician.name) : '?' }}</span>
        <span>{{ l.technician?.name ?? 'Unassigned' }}</span>
        <small>{{ l.jobs.length ? `${l.jobs.length} ${l.jobs.length === 1 ? 'job' : 'jobs'}` : 'Free all day' }}</small>
      </h2>
      <p v-if="!l.jobs.length && !l.technician" class="none">Nothing waiting for a technician.</p>
      <button
        v-for="j in l.jobs"
        :key="j.id"
        type="button"
        class="card"
        :class="[j.status, { overdue: isOverdue(j), selected: j.id === selectedId }]"
        @click="emit('select', j.id)"
      >
        <span class="time"><b>{{ clock(j.scheduledStart) }}</b><small>{{ clock(j.scheduledEnd) }}</small></span>
        <span class="body">
          <b><span v-if="j.priority === 'urgent'" class="dot" aria-label="Urgent" />{{ j.title }}</b>
          <small><Icon n="map-pin" :size="13" />{{ j.customer.name }}</small>
        </span>
        <span class="chip" :class="j.status">{{ isOverdue(j) ? 'Overdue' : STATUS_LABEL[j.status] }}</span>
      </button>
    </section>
  </div>
</template>

<style scoped>
.agenda { display: grid; gap: 14px; }
.group h2 { display: flex; align-items: center; gap: 10px; margin: 0 0 8px; font-size: 15px; }
.group h2 small { margin-left: auto; color: var(--muted); font-weight: 500; font-size: 12.5px; }
.avatar { width: 28px; height: 28px; border-radius: 50%; background: var(--brand); color: #fff; display: grid; place-items: center; font-size: 11px; font-weight: 700; }
.unassigned .avatar { background: #f79009; }
.none { margin: 0; color: var(--muted); font-size: 13.5px; }
.card { width: 100%; display: grid; grid-template-columns: 54px 1fr auto; gap: 10px; align-items: center; text-align: left; padding: 10px 12px; margin-bottom: 8px;
  border-radius: 12px; border: 1px solid var(--line); border-left: 4px solid var(--brand); background: var(--panel); }
.card.en_route { border-left-color: #7a5af8; } .card.in_progress { border-left-color: #f79009; } .card.done { border-left-color: #12805c; background: #fafcfb; }
.card.cancelled { border-left-color: #98a2b3; background: #f7f8fa; } .card.cancelled .body b { text-decoration: line-through; color: var(--muted); } .card.overdue { border-left-color: #d92d20; background: #fff8f7; }
.card.selected { outline: 2px solid var(--text); outline-offset: 1px; }
.time { display: grid; font-variant-numeric: tabular-nums; } .time b { font-size: 14px; } .time small { color: var(--muted); font-size: 12px; }
.body { display: grid; min-width: 0; gap: 2px; }
.body b { font-size: 14px; font-weight: 650; display: flex; align-items: center; gap: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.body small { color: var(--muted); font-size: 12.5px; display: flex; align-items: center; gap: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: #d92d20; }
.chip { font-size: 11.5px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: var(--brand-soft); color: var(--brand-dark); white-space: nowrap; }
.chip.en_route { background: #f4f3ff; color: #5925dc; } .chip.in_progress { background: #fffaeb; color: #b54708; } .chip.done { background: #ecfdf3; color: #067647; }
.chip.cancelled { background: #f2f4f7; color: #475467; } .overdue .chip { background: #fef3f2; color: #b42318; }
</style>
