<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { gql, token } from '../api';

const value = ref('');
const error = ref('');
const router = useRouter();

async function signIn() {
  token.set(value.value.trim());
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
  <form class="signin" @submit.prevent="signIn">
    <h1>Fieldbook</h1>
    <label>API token <input v-model="value" type="password" autocomplete="off" required /></label>
    <button type="submit">Sign in</button>
    <p v-if="error" role="alert">{{ error }}</p>
  </form>
</template>
