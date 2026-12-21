<script setup lang="ts">
import { ref } from 'vue';
import { ApiError, gql, JOB_FIELDS, type Job } from '../api';

const text = ref('');
const results = ref<Job[]>([]);
const error = ref('');
const searched = ref(false);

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
  <section>
    <form @submit.prevent="run">
      <input v-model="text" type="search" placeholder="Search jobs, customers, addresses" aria-label="Search" minlength="2" required />
      <button type="submit">Search</button>
    </form>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <ul>
      <li v-for="j in results" :key="j.id">
        <strong>{{ j.title }}</strong>, {{ j.customer.name }}, {{ new Date(j.scheduledStart).toLocaleString() }} ({{ j.status.replace('_', ' ') }})
      </li>
    </ul>
    <p v-if="searched && results.length === 0">No jobs match.</p>
  </section>
</template>
