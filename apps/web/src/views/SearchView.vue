<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { ApiError, gql, JOB_FIELDS, STATUS_LABEL, type Job } from '../api';
import { localDay } from '../stores/schedule';

const router = useRouter();
const open = (j: Job) => router.push({ path: '/', query: { day: localDay(new Date(j.scheduledStart)), job: j.id } });
const tries = ['radaitor', 'heat pump', 'Leeds school', 'breaker'];

const text = ref('');
const results = ref<Job[]>([]);
const error = ref('');
const searched = ref(false);
const when = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function run() {
  error.value = '';
  try {
    const data = await gql<{ searchJobs: Job[] }>(`query($t: String!) { searchJobs(text: $t) { ${JOB_FIELDS} } }`, { t: text.value });
    results.value = data.searchJobs;
    searched.value = true;
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'Search failed';
  }
}
</script>

<template>
  <section class="search">
    <h1>Search</h1>
    <p class="sub">Jobs, customers, addresses and notes. Typos are fine.</p>
    <form @submit.prevent="run">
      <input v-model="text" type="search" placeholder="Search jobs, customers, addresses and notes (typos are fine)" aria-label="Search" minlength="2" required />
      <button type="submit" class="primary">Search</button>
    </form>
    <p class="tries">Try: <button v-for="t in tries" :key="t" type="button" class="link" @click="text = t; run()">{{ t }}</button></p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <ul class="results">
      <li v-for="j in results" :key="j.id" role="button" tabindex="0" @click="open(j)" @keydown.enter="open(j)">
        <div><strong>{{ j.title }}</strong> <span class="pill" :class="j.status">{{ STATUS_LABEL[j.status] }}</span><span v-if="j.priority === 'urgent'" class="pill urgent">Urgent</span></div>
        <div class="meta">{{ j.customer.name }}, {{ j.customer.address }}</div>
        <div class="meta">{{ when(j.scheduledStart) }}<template v-if="j.technician"> · {{ j.technician.name }}</template></div>
      </li>
    </ul>
    <p v-if="searched && results.length === 0" class="meta">No jobs match.</p>
  </section>
</template>

<style scoped>
.search { max-width: 760px; }
h1 { font-size: 22px; margin: 0 0 4px; }
.sub { color: var(--muted); margin: 0 0 14px; }
form { display: flex; gap: 8px; }
form input { flex: 1; padding: 10px 12px; }
.results { list-style: none; padding: 0; display: grid; gap: 8px; margin-top: 16px; }
.results li { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; cursor: pointer; }
.results li:hover { border-color: #c5cbd8; box-shadow: 0 2px 8px rgb(16 24 40 / 6%); }
.tries { color: var(--muted); font-size: 13px; margin: 10px 0 0; }
.link { border: 0; background: none; color: var(--brand); padding: 0 6px; font-size: 13px; }
.pill.urgent { background: #fef3f2; color: #b42318; }
.meta { color: var(--muted); font-size: 14px; margin-top: 2px; }
.pill { font-size: 12px; text-transform: capitalize; background: var(--brand-soft); color: var(--brand); border-radius: 999px; padding: 1px 8px; margin-left: 6px; }
.pill.done { background: #e7f6ef; color: var(--ok); }
.pill.cancelled { background: #f2f4f7; color: var(--muted); }
</style>
