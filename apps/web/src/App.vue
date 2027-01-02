<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { gql, token } from './api';
import Icon from './components/AppIcon.vue';

const router = useRouter();
const route = useRoute();
const company = ref('');
const person = ref('');
const demo = import.meta.env.VITE_DEMO === '1';

async function loadCompany() {
  if (!token.get()) return;
  try {
    const { me } = await gql<{ me: { name: string; signedInAs: string } }>('{ me { name signedInAs } }');
    company.value = me.name;
    person.value = me.signedInAs;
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
  <div v-if="demo" class="demo-banner" role="region" aria-label="About this demo">
    Fieldbook plans a field team's day: who goes where, when, and what's running late. A made-up heating company,
    with the real API and PostgreSQL running in your browser. <a href="https://github.com/csjony/fieldbook">Source on GitHub</a>
  </div>
  <nav v-if="$route.path !== '/sign-in'" class="topbar" aria-label="Sections">
    <span class="logo"><span class="mark"><Icon n="wrench" :size="16" /></span>Fieldbook</span>
    <div class="tabs">
      <RouterLink to="/"><Icon n="calendar-days" :size="16" /><span>Schedule</span></RouterLink>
      <RouterLink to="/customers" :class="{ 'router-link-exact-active': $route.path.startsWith('/customers') }"><Icon n="users" :size="16" /><span>Customers</span></RouterLink>
      <RouterLink to="/reports"><Icon n="chart-column" :size="16" /><span>Reports</span></RouterLink>
      <RouterLink to="/search"><Icon n="search" :size="16" /><span>Search</span></RouterLink>
    </div>
    <span class="spacer" />
    <span v-if="company" class="company">{{ company }}<small>{{ person }}</small></span>
    <button type="button" class="ghost icon-btn" aria-label="Sign out" title="Sign out" @click="signOut"><Icon n="log-out" :size="17" /></button>
  </nav>
  <main><RouterView /></main>
</template>

<style>
:root {
  --bg: #f3f5f9; --panel: #fff; --line: #e2e6ee; --text: #0f172a; --muted: #5b6478;
  --brand: #2563eb; --brand-dark: #1d4ed8; --brand-soft: #e8efff; --ok: #0f7b55; --warn: #b54708; --err: #c01048;
  --nav: #0d1b2e;
  font-family: 'Albert Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font-size: 15px; -webkit-font-smoothing: antialiased; }
button, input, select, textarea { font: inherit; }
button { cursor: pointer; border: 1px solid var(--line); background: var(--panel); color: var(--text); border-radius: 9px; padding: 6px 12px; transition: border-color .15s, background .15s, box-shadow .15s; }
button:hover { border-color: #c3cad8; }
button.primary { background: var(--brand); border-color: var(--brand); color: #fff; font-weight: 600; box-shadow: 0 1px 2px rgb(37 99 235 / .3); }
button.primary:hover { background: var(--brand-dark); }
button.ghost { background: transparent; }
input, select, textarea { border: 1px solid var(--line); border-radius: 9px; padding: 7px 10px; background: #fff; color: var(--text); }
input:focus, select:focus, textarea:focus, button:focus-visible, a:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
.ic { flex: none; display: block; }
.demo-banner { background: #0b1220; color: #cbd5e1; font-size: 13px; padding: 8px 20px; }
.demo-banner a { color: #93b4ff; }
.topbar { display: flex; gap: 18px; align-items: center; padding: 0 24px; height: 58px; background: var(--nav); color: #cbd5e1; position: sticky; top: 0; z-index: 15; }
.tabs { display: flex; gap: 4px; }
.tabs a { display: inline-flex; align-items: center; gap: 7px; color: #a9b4c7; text-decoration: none; font-weight: 500; font-size: 14.5px; padding: 7px 12px; border-radius: 9px; transition: background .15s, color .15s; }
.tabs a:hover { color: #fff; background: rgb(255 255 255 / .06); }
.tabs a.router-link-exact-active { color: #fff; background: rgb(255 255 255 / .12); }
.logo { display: flex; align-items: center; gap: 9px; font-weight: 700; font-size: 17px; color: #fff; margin-right: 10px; letter-spacing: -.01em; }
.mark { display: inline-grid; place-items: center; width: 30px; height: 30px; border-radius: 9px; background: linear-gradient(135deg, #60a5fa, #2563eb); color: #fff; }
.spacer { flex: 1; }
.company { color: #cbd5e1; font-size: 14px; display: flex; align-items: center; gap: 8px; }
.company::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: #34d399; box-shadow: 0 0 0 3px rgb(52 211 153 / .2); }
.company small { color: #93a1b8; font-size: 13px; }
.icon-btn { display: grid; place-items: center; width: 36px; height: 36px; padding: 0; color: #cbd5e1; border-color: transparent; }
.icon-btn:hover { background: rgb(255 255 255 / .08); color: #fff; border-color: transparent; }
main { padding: 22px 24px; max-width: 1480px; margin: 0 auto; }
.error { color: var(--err); }
@media (max-width: 760px) {
  .topbar { height: auto; flex-wrap: wrap; gap: 6px 10px; padding: 10px 12px 0; }
  .company { display: none; }
  .tabs { order: 3; flex: 1 1 100%; overflow-x: auto; margin: 0 -12px; padding: 0 12px 8px; scrollbar-width: none; }
  .tabs a { flex: none; padding: 7px 10px; font-size: 14px; }
  main { padding: 14px 12px 32px; }
}
</style>
