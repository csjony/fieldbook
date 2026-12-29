<script setup lang="ts">
import { ICONS } from '../icons';
defineProps<{ n: string; size?: number }>();
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -->
  <svg class="ic" :width="size ?? 18" :height="size ?? 18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="ICONS[n] ?? ''" />
</template>
