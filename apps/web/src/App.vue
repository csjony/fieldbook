<script setup lang="ts">
import { useRouter } from 'vue-router';
import { token } from './api';

const router = useRouter();
function signOut() {
  token.clear();
  void router.push('/sign-in');
}
</script>

<template>
  <nav v-if="$route.path !== '/sign-in'">
    <strong>Fieldbook</strong>
    <RouterLink to="/">Schedule</RouterLink>
    <RouterLink to="/search">Search</RouterLink>
    <button type="button" @click="signOut">Sign out</button>
  </nav>
  <main><RouterView /></main>
</template>

<style>
body { font-family: system-ui, sans-serif; margin: 0; background: #f8f9fb; color: #101828; }
nav { display: flex; gap: 16px; align-items: center; padding: 12px 20px; background: #fff; border-bottom: 1px solid #eaecf0; }
main { padding: 20px; }
</style>
