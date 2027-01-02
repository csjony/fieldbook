<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { clock, isOverdue, duration, STATUS_LABEL, type Availability, type Job, type JobEvent, type Priority } from '../api';
import { NEXT_STATUS } from '../stores/schedule';

const props = defineProps<{
  job: Job;
  events: JobEvent[];
  availability: (start: string, minutes: number, jobId: string) => Promise<Availability[]>;
}>();
const emit = defineEmits<{
  close: [];
  status: [Job['status']];
  assign: [string | null];
  move: [string, number];
  details: [{ title: string; notes: string; priority: Priority }];
  note: [string];
}>();

const open = computed(() => props.job.status !== 'done' && props.job.status !== 'cancelled');
// Nobody can be on the way to a job that nobody has.
const actions = computed(() => (NEXT_STATUS[props.job.status] ?? []).filter((a) => a.to !== 'en_route' || props.job.technician));
const when = computed(() => new Date(props.job.scheduledStart).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }));

// Who could take it: loaded when the job changes, so the dispatcher sees free and busy at a glance.
const who = ref<Availability[]>([]);
async function loadWho() {
  who.value = open.value ? await props.availability(props.job.scheduledStart, props.job.durationMinutes, props.job.id) : [];
}

// Moving the job: same day, new time and length.
const moveTime = ref('');
const moveMinutes = ref(60);
const editing = ref(false);
const form = ref({ title: '', notes: '', priority: 'normal' as Priority });
const note = ref('');

watch(
  () => [props.job.id, props.job.version],
  () => {
    const s = new Date(props.job.scheduledStart);
    moveTime.value = `${String(s.getHours()).padStart(2, '0')}:${String(s.getMinutes()).padStart(2, '0')}`;
    moveMinutes.value = props.job.durationMinutes;
    form.value = { title: props.job.title, notes: props.job.notes, priority: props.job.priority };
    editing.value = false;
    void loadWho();
  },
  { immediate: true },
);

function move() {
  const s = new Date(props.job.scheduledStart);
  const [h, m] = moveTime.value.split(':').map(Number);
  s.setHours(h ?? 0, m ?? 0, 0, 0);
  emit('move', s.toISOString(), moveMinutes.value);
}
function sendNote() {
  if (!note.value.trim()) return;
  emit('note', note.value.trim());
  note.value = '';
}
const durations = [30, 45, 60, 90, 120, 180, 240];
const stamp = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
</script>

<template>
  <div class="drawer" role="dialog" aria-label="Job details" :data-testid="`drawer-${job.id}`">
    <header>
      <div>
        <div class="chips">
          <span class="chip" :class="job.status">{{ STATUS_LABEL[job.status] }}</span>
          <span v-if="job.priority === 'urgent'" class="chip urgent">Urgent</span>
          <span v-if="isOverdue(job)" class="chip overdue">Overdue</span>
        </div>
        <h2>{{ job.title }}</h2>
      </div>
      <button type="button" class="ghost close" aria-label="Close" @click="emit('close')">×</button>
    </header>

    <dl class="facts">
      <div><dt>When</dt><dd>{{ when }}, {{ clock(job.scheduledStart) }} to {{ clock(job.scheduledEnd) }} <small>({{ duration(job.durationMinutes) }})</small></dd></div>
      <div>
        <dt>Customer</dt>
        <dd><RouterLink :to="`/customers/${job.customer.id}`">{{ job.customer.name }}</RouterLink><br /><small>{{ job.customer.address }}</small></dd>
      </div>
      <div><dt>Technician</dt><dd>{{ job.technician?.name ?? 'Not assigned yet' }}</dd></div>
      <div v-if="job.notes"><dt>Notes</dt><dd class="notes">{{ job.notes }}</dd></div>
    </dl>
    <p v-if="isOverdue(job)" class="flag">Still open after its planned end. Check in with the technician.</p>

    <div v-if="actions.length" class="actions">
      <button v-for="a in actions" :key="a.to" type="button" :class="a.to === 'cancelled' ? 'danger-ghost' : 'primary'" @click="emit('status', a.to)">{{ a.label }}</button>
    </div>

    <section v-if="job.status === 'scheduled' && who.length" class="block">
      <h3>Who can take it</h3>
      <ul class="who">
        <li v-for="a in who" :key="a.technician.id" :class="{ busy: !a.free, current: job.technician?.id === a.technician.id }">
          <div>
            <strong>{{ a.technician.name }}</strong>
            <small>{{ a.free ? (a.technician.skills?.join(', ') || 'Free') : `Busy: ${a.conflict}` }}</small>
          </div>
          <span v-if="job.technician?.id === a.technician.id" class="tag">Assigned</span>
          <button v-else-if="a.free" type="button" @click="emit('assign', a.technician.id)">Assign</button>
        </li>
      </ul>
      <button v-if="job.technician" type="button" class="link" @click="emit('assign', null)">Take off {{ job.technician.name }}'s day</button>
    </section>

    <section v-if="job.status === 'scheduled'" class="block">
      <h3>Move</h3>
      <form class="move" @submit.prevent="move">
        <input v-model="moveTime" type="time" step="900" aria-label="New start time" required />
        <select v-model.number="moveMinutes" aria-label="New length">
          <option v-for="d in durations" :key="d" :value="d">{{ duration(d) }}</option>
        </select>
        <button type="submit">Move</button>
      </form>
    </section>

    <section v-if="open" class="block">
      <h3>Details <button v-if="!editing" type="button" class="link" @click="editing = true">Edit</button></h3>
      <form v-if="editing" class="edit" @submit.prevent="emit('details', form)">
        <label>What needs doing <input v-model="form.title" maxlength="200" required /></label>
        <label>Notes <textarea v-model="form.notes" rows="3" maxlength="5000" /></label>
        <label class="check"><input v-model="form.priority" type="checkbox" true-value="urgent" false-value="normal" /> Urgent</label>
        <div class="row-end">
          <button type="button" @click="editing = false">Cancel</button>
          <button type="submit" class="primary">Save</button>
        </div>
      </form>
    </section>

    <section class="block">
      <h3>History</h3>
      <form class="note" @submit.prevent="sendNote">
        <input v-model="note" placeholder="Add a note for the team" maxlength="2000" aria-label="Note" />
        <button type="submit" :disabled="!note.trim()">Add</button>
      </form>
      <ol class="history">
        <li v-for="e in [...events].reverse()" :key="e.id" :class="e.kind">
          <span class="ev-dot" />
          <div><p>{{ e.message }}</p><small>{{ stamp(e.at) }}<template v-if="e.by"> · {{ e.by }}</template></small></div>
        </li>
      </ol>
    </section>
  </div>
</template>

<style scoped>
.drawer { position: fixed; top: 0; right: 0; bottom: 0; width: min(430px, 100vw); background: var(--panel); border-left: 1px solid var(--line);
  box-shadow: -18px 0 40px rgb(16 24 40 / 12%); padding: 20px 22px; overflow-y: auto; z-index: 20; display: grid; gap: 16px; align-content: start; }
header { display: flex; justify-content: space-between; gap: 12px; }
h2 { margin: 6px 0 0; font-size: 20px; line-height: 1.25; }
h3 { font-size: 13px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin: 0 0 8px; display: flex; justify-content: space-between; align-items: center; }
.close { font-size: 22px; line-height: 1; padding: 2px 10px; }
.chips { display: flex; gap: 6px; }
.chip { font-size: 12px; font-weight: 600; padding: 2px 9px; border-radius: 999px; background: #eef4ff; color: #1d4ed8; }
.chip.en_route { background: #f4f3ff; color: #5925dc; } .chip.in_progress { background: #fffaeb; color: #b54708; }
.chip.done { background: #ecfdf3; color: #067647; } .chip.cancelled { background: #f2f4f7; color: #475467; }
.chip.urgent, .chip.overdue { background: #fef3f2; color: #b42318; }
.facts { margin: 0; display: grid; gap: 10px; }
.facts div { display: grid; grid-template-columns: 92px 1fr; gap: 8px; }
dt { color: var(--muted); font-size: 13px; } dd { margin: 0; font-size: 14px; } dd small { color: var(--muted); }
.notes { white-space: pre-wrap; }
.flag { margin: 0; color: #b42318; background: #fef3f2; padding: 8px 10px; border-radius: 8px; font-size: 13.5px; }
.actions { display: flex; gap: 8px; }
.actions button { flex: 1; padding: 9px; }
.danger-ghost { color: #b42318; }
.block { border-top: 1px solid var(--line); padding-top: 14px; }
.who { list-style: none; margin: 0 0 6px; padding: 0; display: grid; gap: 6px; }
.who li { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 10px; }
.who li strong { display: block; font-size: 14px; } .who li small { color: var(--muted); font-size: 12.5px; }
.who li.busy { background: #f9fafb; } .who li.busy strong { color: #667085; }
.who li.current { border-color: #84adff; background: #f5f8ff; }
.tag { font-size: 12px; color: #1d4ed8; font-weight: 600; }
.link { border: 0; background: none; color: var(--brand); padding: 2px 0; font-size: 13.5px; text-transform: none; letter-spacing: 0; }
.move, .note { display: flex; gap: 6px; } .note input { flex: 1; }
.edit { display: grid; gap: 10px; } .edit label { display: grid; gap: 4px; font-size: 13px; color: var(--muted); }
.edit .check { display: flex; align-items: center; gap: 6px; color: var(--text); }
.row-end { display: flex; justify-content: flex-end; gap: 8px; }
.history { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 10px; }
.history li { display: flex; gap: 10px; }
.history p { margin: 0; font-size: 14px; } .history small { color: var(--muted); font-size: 12px; }
.ev-dot { flex: none; width: 9px; height: 9px; border-radius: 50%; background: #98a2b3; margin-top: 5px; }
.history .note .ev-dot { background: #f79009; } .history .status .ev-dot { background: #12805c; } .history .assigned .ev-dot { background: var(--brand); }
.history .note p { background: #fffaeb; padding: 6px 9px; border-radius: 8px; }
</style>
