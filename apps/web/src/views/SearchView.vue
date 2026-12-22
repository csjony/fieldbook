<script setup lang="ts">
import { ref } from 'vue';
import { ApiError, gql, JOB_FIELDS, type Job } from '../api';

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
    <form @submit.prevent="run">
      <input v-model="text" type="search" placeholder="Search jobs, customers, addresses and notes (typos are fine)" aria-label="Search" minlength="2" required />
      <button type="submit" class="primary">Search</button>
    </form>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <ul class="results">
      <li v-for="j in results" :key="j.id">
        <div><strong>{{ j.title }}</strong> <span class="pill" :class="j.status">{{ j.status.replace('_', ' ') }}</span></div>
        <div class="meta">{{ j.customer.name }}, {{ j.customer.address }}</div>
        <div class="meta">{{ when(j.scheduledStart) }}<template v-if="j.technician"> · {{ j.technician.name }}</template></div>
      </li>
    </ul>
    <p v-if="searched && results.length === 0" class="meta">No jobs match.</p>
  </section>
</template>

<style scoped>
.search { max-width: 760px; }
h1 { font-size: 22px; margin: 0 0 14px; }
form { display: flex; gap: 8px; }
form input { flex: 1; padding: 10px 12px; }
.results { list-style: none; padding: 0; display: grid; gap: 8px; margin-top: 16px; }
.results li { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; }
.meta { color: var(--muted); font-size: 14px; margin-top: 2px; }
.pill { font-size: 12px; text-transform: capitalize; background: var(--brand-soft); color: var(--brand); border-radius: 999px; padding: 1px 8px; margin-left: 6px; }
.pill.done { background: #e7f6ef; color: var(--ok); }
.pill.cancelled { background: #f2f4f7; color: var(--muted); }
</style>
