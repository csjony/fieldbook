<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { gql, type Technician } from '../api';
import type { NewJob } from '../stores/schedule';

const props = defineProps<{ day: string; technicians: Technician[]; submit: (job: NewJob) => Promise<string | null> }>();
const emit = defineEmits<{ close: [] }>();

const customers = ref<{ id: string; name: string; address: string }[]>([]);
const form = ref({ customerId: '', technicianId: '', title: '', notes: '', time: '09:00', durationMinutes: 60 });
const error = ref('');
const busy = ref(false);
const durations = [30, 45, 60, 90, 120, 180, 240];
const label = (m: number) => (m < 60 ? `${m} min` : `${m / 60} h`.replace('.5 h', ' h 30 min'));
const valid = computed(() => form.value.customerId && form.value.title.trim());

onMounted(async () => {
  customers.value = (await gql<{ customers: typeof customers.value }>('{ customers { id name address } }')).customers;
  form.value.customerId = customers.value[0]?.id ?? '';
});

async function save() {
  busy.value = true;
  error.value = '';
  const f = form.value;
  const msg = await props.submit({
    customerId: f.customerId,
    technicianId: f.technicianId || null,
    title: f.title,
    notes: f.notes,
    start: new Date(`${props.day}T${f.time}:00`).toISOString(),
    durationMinutes: f.durationMinutes,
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
        <label>Duration
          <select v-model.number="form.durationMinutes"><option v-for="d in durations" :key="d" :value="d">{{ label(d) }}</option></select>
        </label>
        <label>Technician
          <select v-model="form.technicianId"><option value="">Unassigned</option><option v-for="t in technicians" :key="t.id" :value="t.id">{{ t.name }}</option></select>
        </label>
      </div>
      <label>Notes <textarea v-model="form.notes" rows="3" maxlength="5000" placeholder="Gate code, parking, parts to bring" /></label>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <footer>
        <button type="button" @click="emit('close')">Cancel</button>
        <button type="submit" class="primary" :disabled="!valid || busy">Book job</button>
      </footer>
    </form>
  </div>
</template>

<style scoped>
.backdrop { position: fixed; inset: 0; background: rgb(16 24 40 / 45%); display: grid; place-items: center; padding: 16px; z-index: 10; }
.dialog { width: min(560px, 100%); background: var(--panel); border-radius: 14px; padding: 22px; display: grid; gap: 12px; box-shadow: 0 20px 50px rgb(16 24 40 / 25%); }
h2 { margin: 0 0 4px; font-size: 18px; }
label { display: grid; gap: 5px; font-size: 13px; color: var(--muted); }
.row { display: grid; grid-template-columns: 1fr 1fr 1.4fr; gap: 10px; }
footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
</style>
