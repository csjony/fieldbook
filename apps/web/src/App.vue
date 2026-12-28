<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { gql, token } from './api';

const router = useRouter();
const route = useRoute();
const company = ref('');
const demo = import.meta.env.VITE_DEMO === '1';

async function loadCompany() {
  if (!token.get()) return;
  try {
    company.value = (await gql<{ me: { name: string } }>('{ me { name } }')).me.name;
  } catch {
    company.value = '';
  }
}
onMounted(loadCompany);
watch(() => route.path, (p, old) => old === '/sign-in' && loadCompany());

function signOut() {
  token.clear();
  sessionStorage.setItem('fieldbook.signedOut', '1');
  company.value = '';
  void router.push('/sign-in');
}
</script>

<template>
  <div v-if="demo" class="demo-banner">
    Live demo: the real Fieldbook GraphQL API and PostgreSQL schema (with row-level security) running in your browser on PGlite.
    Your changes stay in this tab; reloading starts fresh. <a href="https://github.com/csjony/fieldbook">Source on GitHub</a>
  </div>
  <nav v-if="$route.path !== '/sign-in'" class="topbar">
    <span class="logo"><span class="mark">F</span> Fieldbook</span>
    <RouterLink to="/">Schedule</RouterLink>
    <RouterLink to="/customers" :class="{ 'router-link-exact-active': $route.path.startsWith('/customers') }">Customers</RouterLink>
    <RouterLink to="/reports">Reports</RouterLink>
    <RouterLink to="/search">Search</RouterLink>
    <span class="spacer" />
    <span v-if="company" class="company">{{ company }}</span>
    <button type="button" class="ghost" @click="signOut">Sign out</button>
  </nav>
  <main><RouterView /></main>
</template>

<style>
:root {
  --bg: #f4f6fa; --panel: #fff; --line: #e3e7ef; --text: #101828; --muted: #667085;
  --brand: #2f6fe4; --brand-soft: #e8f0ff; --ok: #12805c; --warn: #b54708; --err: #c01048;
  font-family: Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font-size: 15px; }
button, input, select, textarea { font: inherit; }
button { cursor: pointer; border: 1px solid var(--line); background: var(--panel); color: var(--text); border-radius: 8px; padding: 6px 12px; }
button:hover { border-color: #c5cbd8; }
button.primary { background: var(--brand); border-color: var(--brand); color: #fff; font-weight: 600; }
button.ghost { background: transparent; }
input, select, textarea { border: 1px solid var(--line); border-radius: 8px; padding: 7px 10px; background: #fff; color: var(--text); }
input:focus, select:focus, textarea:focus, button:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
.demo-banner { background: #101828; color: #d0d5dd; font-size: 13px; padding: 8px 20px; }
.demo-banner a { color: #8bb4ff; }
.topbar { display: flex; gap: 20px; align-items: center; padding: 10px 24px; background: var(--panel); border-bottom: 1px solid var(--line); position: sticky; top: 0; z-index: 15; }
.topbar a { color: var(--muted); text-decoration: none; font-weight: 500; padding: 6px 2px; border-bottom: 2px solid transparent; }
.topbar a.router-link-exact-active { color: var(--text); border-color: var(--brand); }
.logo { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 17px; margin-right: 8px; }
.mark { display: inline-grid; place-items: center; width: 28px; height: 28px; border-radius: 8px; background: var(--brand); color: #fff; font-size: 15px; }
.spacer { flex: 1; }
.company { color: var(--muted); font-size: 14px; display: flex; align-items: center; gap: 8px; }
.company::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: #12b76a; }
main { padding: 22px 24px; max-width: 1480px; margin: 0 auto; }
.error { color: var(--err); }
</style>
