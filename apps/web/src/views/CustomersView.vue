<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { clock, gql, JOB_FIELDS, message, STATUS_LABEL, type Customer, type Job } from '../api';
import { localDay } from '../stores/schedule';

const route = useRoute();
const router = useRouter();
const customers = ref<Customer[]>([]);
const filter = ref('');
const detail = ref<(Customer & { jobs: Job[] }) | null>(null);
const error = ref('');

const shown = computed(() => {
  const f = filter.value.trim().toLowerCase();
  return f ? customers.value.filter((c) => `${c.name} ${c.address}`.toLowerCase().includes(f)) : customers.value;
});
const selectedId = computed(() => (typeof route.params.id === 'string' ? route.params.id : null));

onMounted(async () => {
  try {
    customers.value = (await gql<{ customers: Customer[] }>('{ customers { id name address jobCount lastVisit } }')).customers;
    if (!selectedId.value && customers.value[0]) void router.replace(`/customers/${customers.value[0].id}`);
  } catch (e) {
    error.value = message(e, 'Could not load customers');
  }
});
watch(
  selectedId,
  async (id) => {
    detail.value = null;
    if (!id) return;
    const data = await gql<{ customer: (Customer & { jobs: Job[] }) | null }>(
      `query($id: ID!) { customer(id: $id) { id name address jobCount lastVisit jobs(limit: 30) { ${JOB_FIELDS} } } }`,
      { id },
    );
    detail.value = data.customer;
  },
  { immediate: true },
);

const date = (iso: string) => new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const upcoming = computed(() =>
  (detail.value?.jobs.filter((j) => new Date(j.scheduledStart) >= new Date() && j.status !== 'cancelled') ?? []).slice().reverse(),
);
const past = computed(() => detail.value?.jobs.filter((j) => !upcoming.value.some((u) => u.id === j.id)) ?? []);
const openJob = (j: Job) => router.push({ path: '/', query: { day: localDay(new Date(j.scheduledStart)), job: j.id } });
</script>

<template>
  <section class="customers">
    <section class="list">
      <h1>Customers <small>{{ customers.length }}</small></h1>
      <input v-model="filter" type="search" placeholder="Filter by name or address" aria-label="Filter customers" />
      <p v-if="error" class="error">{{ error }}</p>
      <RouterLink v-for="c in shown" :key="c.id" :to="`/customers/${c.id}`" class="row" :class="{ on: c.id === selectedId }">
        <strong>{{ c.name }}</strong>
        <small>{{ c.address }}</small>
        <small class="meta">{{ c.jobCount }} jobs<template v-if="c.lastVisit"> · last visit {{ date(c.lastVisit) }}</template></small>
      </RouterLink>
    </section>

    <article v-if="detail" class="detail" :data-testid="`customer-${detail.id}`">
      <header>
        <h2>{{ detail.name }}</h2>
        <p>{{ detail.address }}</p>
        <div class="stats">
          <span><b>{{ detail.jobCount }}</b> jobs</span>
          <span><b>{{ upcoming.length }}</b> coming up</span>
          <span>Last visit <b>{{ detail.lastVisit ? date(detail.lastVisit) : 'none yet' }}</b></span>
        </div>
      </header>
      <h3 v-if="upcoming.length">Coming up</h3>
      <button v-for="j in upcoming" :key="j.id" type="button" class="job" @click="openJob(j)">
        <span class="when">{{ date(j.scheduledStart) }}<small>{{ clock(j.scheduledStart) }}</small></span>
        <span class="what"><strong>{{ j.title }}</strong><small>{{ j.technician?.name ?? 'Not assigned yet' }}</small></span>
        <span class="st" :class="j.status">{{ STATUS_LABEL[j.status] }}</span>
      </button>
      <h3>History</h3>
      <p v-if="!past.length" class="muted">No earlier visits.</p>
      <button v-for="j in past" :key="j.id" type="button" class="job" @click="openJob(j)">
        <span class="when">{{ date(j.scheduledStart) }}<small>{{ clock(j.scheduledStart) }}</small></span>
        <span class="what"><strong>{{ j.title }}</strong><small>{{ j.technician?.name ?? 'Not assigned' }}</small></span>
        <span class="st" :class="j.status">{{ STATUS_LABEL[j.status] }}</span>
      </button>
    </article>
  </section>
</template>

<style scoped>
.customers { display: grid; grid-template-columns: 340px 1fr; gap: 18px; align-items: start; }
.list { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 14px; display: grid; gap: 4px; max-height: calc(100vh - 140px); overflow: auto; }
.list h1 { font-size: 18px; margin: 2px 4px 8px; } .list h1 small { color: var(--muted); font-weight: 500; }
.list input { margin-bottom: 6px; }
.row { display: grid; padding: 9px 10px; border-radius: 10px; color: var(--text); text-decoration: none; }
.row:hover { background: #f5f7fb; } .row.on { background: var(--brand-soft); }
.row strong { font-size: 14px; } .row small { color: var(--muted); font-size: 12.5px; } .row .meta { color: #475467; }
.detail { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 22px 24px; }
.detail h2 { margin: 0; font-size: 22px; } .detail header p { margin: 4px 0 12px; color: var(--muted); }
.stats { display: flex; gap: 18px; color: var(--muted); font-size: 14px; padding-bottom: 14px; border-bottom: 1px solid var(--line); }
.stats b { color: var(--text); }
h3 { font-size: 13px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin: 18px 0 8px; }
.job { width: 100%; display: grid; grid-template-columns: 130px 1fr auto; gap: 12px; align-items: center; text-align: left; border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; margin-bottom: 6px; }
.job:hover { background: #f9fafb; }
.when { display: grid; font-weight: 600; font-size: 14px; } .when small, .what small { color: var(--muted); font-weight: 400; font-size: 12.5px; }
.what { display: grid; }
.st { font-size: 12px; font-weight: 600; padding: 2px 9px; border-radius: 999px; background: #eef4ff; color: #1d4ed8; }
.st.done { background: #ecfdf3; color: #067647; } .st.cancelled { background: #f2f4f7; color: #475467; } .st.in_progress { background: #fffaeb; color: #b54708; }
.muted { color: var(--muted); }
@media (max-width: 860px) { .customers { grid-template-columns: 1fr; } }
</style>
