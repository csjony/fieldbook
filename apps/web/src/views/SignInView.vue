<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { gql, token } from '../api';

const value = ref('');
const error = ref('');
const router = useRouter();
const demoToken = import.meta.env.VITE_DEMO_TOKEN as string | undefined;

async function signIn(t = value.value) {
  token.set(t.trim());
  try {
    await gql('{ me { id } }');
    await router.push('/');
  } catch {
    token.clear();
    error.value = 'That API token was not accepted.';
  }
}
</script>

<template>
  <div class="signin-wrap">
    <form class="signin" @submit.prevent="signIn()">
      <div class="logo"><span class="mark">F</span> Fieldbook</div>
      <p class="lead">Scheduling for field service teams.</p>
      <template v-if="demoToken">
        <button type="button" class="primary wide" @click="signIn(demoToken)">Sign in as the demo dispatcher</button>
        <p class="hint">Northwind Heating, a demo company with four technicians and a day of booked jobs.</p>
        <div class="or">or use an API token</div>
      </template>
      <label>API token <input v-model="value" type="password" autocomplete="off" :required="!demoToken" /></label>
      <button type="submit" :class="demoToken ? '' : 'primary'">Sign in</button>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </form>
  </div>
</template>

<style scoped>
.signin-wrap { display: grid; place-items: center; min-height: 70vh; }
.signin { width: min(400px, 100%); background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 28px; display: grid; gap: 12px; box-shadow: 0 10px 30px rgb(16 24 40 / 6%); }
.lead { margin: 0 0 6px; color: var(--muted); }
label { display: grid; gap: 6px; font-size: 14px; color: var(--muted); }
.wide { width: 100%; padding: 10px; }
.hint { margin: 0; font-size: 13px; color: var(--muted); }
.or { text-align: center; font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: .5px; margin-top: 6px; }
</style>
