<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { duration, gql, type Availability, type Customer } from '../api';
import type { NewJob } from '../stores/schedule';

const props = defineProps<{
  day: string;
  submit: (job: NewJob) => Promise<string | null>;
  availability: (start: string, minutes: number) => Promise<Availability[]>;
}>();
const emit = defineEmits<{ close: [] }>();

const customers = ref<Customer[]>([]);
const form = ref({ customerId: '', technicianId: '', title: '', notes: '', time: '09:00', durationMinutes: 60, urgent: false });
const error = ref('');
const busy = ref(false);
const who = ref<Availability[]>([]);
const durations = [30, 45, 60, 90, 120, 180, 240];
const valid = computed(() => form.value.customerId && form.value.title.trim());
const start = computed(() => new Date(`${props.day}T${form.value.time || '09:00'}:00`).toISOString());

onMounted(async () => {
  customers.value = (await gql<{ customers: Customer[] }>('{ customers { id name address } }')).customers;
  form.value.customerId = customers.value[0]?.id ?? '';
});

// Who is free at the chosen time, so the dispatcher never picks someone who is booked.
watch(
  () => [form.value.time, form.value.durationMinutes],
  async () => {
    who.value = await props.availability(start.value, form.value.durationMinutes);
    const picked = who.value.find((a) => a.technician.id === form.value.technicianId);
    if (picked && !picked.free) form.value.technicianId = '';
  },
  { immediate: true },
);

async function save() {
  busy.value = true;
  error.value = '';
  const f = form.value;
  const msg = await props.submit({
    customerId: f.customerId,
    technicianId: f.technicianId || null,
    title: f.title,
    notes: f.notes,
    start: start.value,
    durationMinutes: f.durationMinutes,
    priority: f.urgent ? 'urgent' : 'normal',
  });
  busy.value = false;
  if (msg) error.value = msg;
  else emit('close');
}
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <form class="dialog" role="dialog" aria-label="New job" @submit.prevent="save">
      <h2>New job on {{ new Date(`${day}T12:00:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }) }}</h2>
      <label>Customer
        <select v-model="form.customerId" required>
          <option v-for="c in customers" :key="c.id" :value="c.id">{{ c.name }}, {{ c.address }}</option>
        </select>
      </label>
      <label>What needs doing <input v-model="form.title" placeholder="Annual boiler service" maxlength="200" required /></label>
      <div class="row">
        <label>Start <input v-model="form.time" type="time" step="900" required /></label>
        <label>Length
          <select v-model.number="form.durationMinutes"><option v-for="d in durations" :key="d" :value="d">{{ duration(d) }}</option></select>
        </label>
      </div>
      <fieldset class="who">
        <legend>Technician</legend>
        <label class="pick" :class="{ on: form.technicianId === '' }">
          <input v-model="form.technicianId" type="radio" value="" /> <span><strong>Decide later</strong><small>Stays in Unassigned</small></span>
        </label>
        <label v-for="a in who" :key="a.technician.id" class="pick" :class="{ on: form.technicianId === a.technician.id, busy: !a.free }">
          <input v-model="form.technicianId" type="radio" :value="a.technician.id" :disabled="!a.free" />
          <span><strong>{{ a.technician.name }}</strong><small>{{ a.free ? a.technician.skills?.join(', ') || 'Free' : `Busy: ${a.conflict}` }}</small></span>
        </label>
      </fieldset>
      <label>Notes <textarea v-model="form.notes" rows="2" maxlength="5000" placeholder="Gate code, parking, parts to bring" /></label>
      <label class="check"><input v-model="form.urgent" type="checkbox" /> Urgent</label>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <footer>
        <button type="button" @click="emit('close')">Cancel</button>
        <button type="submit" class="primary" :disabled="!valid || busy">Book job</button>
      </footer>
    </form>
  </div>
</template>

<style scoped>
.backdrop { position: fixed; inset: 0; background: rgb(16 24 40 / 45%); display: grid; place-items: center; padding: 16px; z-index: 30; }
.dialog { width: min(600px, 100%); max-height: 94vh; overflow: auto; background: var(--panel); border-radius: 16px; padding: 22px 24px; display: grid; gap: 12px; box-shadow: 0 24px 60px rgb(16 24 40 / 28%); }
h2 { margin: 0 0 4px; font-size: 19px; }
label { display: grid; gap: 5px; font-size: 13px; color: var(--muted); }
.row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.who { border: 0; padding: 0; margin: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.who legend { font-size: 13px; color: var(--muted); margin-bottom: 5px; }
.pick { display: flex; gap: 8px; align-items: flex-start; border: 1px solid var(--line); border-radius: 10px; padding: 8px 10px; cursor: pointer; color: var(--text); }
.pick input { margin-top: 3px; }
.pick strong { display: block; font-size: 13.5px; } .pick small { color: var(--muted); font-size: 12px; }
.pick.on { border-color: var(--brand); background: var(--brand-soft); }
.pick.busy { opacity: .6; cursor: not-allowed; }
.check { display: flex; align-items: center; gap: 6px; color: var(--text); }
footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
</style>
