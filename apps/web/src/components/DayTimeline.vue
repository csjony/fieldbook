<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { clock, isOverdue, initials, STATUS_LABEL, type Job, type Technician } from '../api';
import { localDay, placeJobs, visibleHours } from '../stores/schedule';

const props = defineProps<{ day: string; lanes: { technician: Technician | null; jobs: Job[] }[]; selectedId: string | null }>();
const emit = defineEmits<{ select: [string]; drop: [string, string | null, string] }>();

const hours = computed(() => visibleHours(props.lanes.flatMap((l) => l.jobs), props.day));
const ticks = computed(() => Array.from({ length: hours.value.to - hours.value.from + 1 }, (_, i) => hours.value.from + i));
const rows = computed(() =>
  props.lanes.map((lane) => {
    const placed = placeJobs(lane.jobs, props.day, hours.value);
    const booked = lane.jobs.filter((j) => j.status !== 'cancelled').reduce((n, j) => n + j.durationMinutes, 0);
    return { ...lane, placed, height: Math.max(1, ...placed.map((p) => p.row + 1)), booked };
  }),
);

// A line at the current time when the board shows today.
const now = ref(new Date());
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => (timer = setInterval(() => (now.value = new Date()), 60_000)));
onBeforeUnmount(() => clearInterval(timer));
const nowLeft = computed(() => {
  if (localDay(now.value) !== props.day) return null;
  const h = now.value.getHours() + now.value.getMinutes() / 60;
  if (h < hours.value.from || h > hours.value.to) return null;
  return ((h - hours.value.from) / (hours.value.to - hours.value.from)) * 100;
});

const label = (h: number) => `${String(h).padStart(2, '0')}:00`;
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

// Drag a job to another time or another technician: it snaps to 15 minutes, and a marker shows where it lands.
// A press without moving is a click, which opens the job as before (and Enter does the same from the keyboard).
const board = ref<HTMLElement | null>(null);
const drag = ref<{ id: string; dx: number; dy: number; lane: number; mins: number; minutes: number } | null>(null);
let start: { id: string; x0: number; y0: number; moved: boolean; minutes: number; lane0: number; track: DOMRect; off: number } | null = null;
let suppressClick = false;
function down(e: PointerEvent, job: Job, lane: number) {
  if (e.button !== 0 || job.status !== 'scheduled') return;
  const el = e.currentTarget as HTMLElement;
  start = { id: job.id, x0: e.clientX, y0: e.clientY, moved: false, minutes: job.durationMinutes, lane0: lane, track: el.parentElement!.getBoundingClientRect(), off: e.clientX - el.getBoundingClientRect().left };
  el.setPointerCapture(e.pointerId);
}
function move(e: PointerEvent) {
  if (!start) return;
  const dx = e.clientX - start.x0, dy = e.clientY - start.y0;
  if (!start.moved && Math.hypot(dx, dy) < 5) return;
  start.moved = true;
  const lanes = [...(board.value?.querySelectorAll<HTMLElement>('.lane') ?? [])];
  let lane = lanes.findIndex((l) => { const r = l.getBoundingClientRect(); return e.clientY >= r.top && e.clientY < r.bottom; });
  if (lane < 0) lane = drag.value?.lane ?? start.lane0;
  const span = (hours.value.to - hours.value.from) * 60;
  const raw = hours.value.from * 60 + ((e.clientX - start.off - start.track.left) / start.track.width) * span;
  const mins = Math.min(hours.value.to * 60 - start.minutes, Math.max(hours.value.from * 60, Math.round(raw / 15) * 15));
  drag.value = { id: start.id, dx, dy, lane, mins, minutes: start.minutes };
}
function up() {
  const s = start, d = drag.value;
  start = null;
  drag.value = null;
  if (!s?.moved || !d) return;
  suppressClick = true;
  setTimeout(() => (suppressClick = false), 0);
  const when = new Date(`${props.day}T00:00:00`);
  when.setMinutes(d.mins);
  emit('drop', d.id, rows.value[d.lane]?.technician?.id ?? null, when.toISOString());
}
function cancelDrag(e: KeyboardEvent) { if (e.key === 'Escape' && start) { start = null; drag.value = null; } }
onMounted(() => addEventListener('keydown', cancelDrag));
onBeforeUnmount(() => removeEventListener('keydown', cancelDrag));
const pct = (m: number) => ((m - hours.value.from * 60) / ((hours.value.to - hours.value.from) * 60)) * 100;
</script>

<template>
  <div ref="board" class="timeline" :class="{ dragging: drag }" role="region" aria-label="Day board" tabindex="0">
    <div class="axis" aria-hidden="true">
      <div class="lane-head" />
      <div class="track">
        <span v-for="h in ticks" :key="h" class="tick" :style="{ left: `${((h - hours.from) / (hours.to - hours.from)) * 100}%` }">{{ label(h) }}</span>
      </div>
    </div>
    <div v-for="(r, li) in rows" :key="r.technician?.id ?? 'none'" class="lane" :class="{ unassigned: !r.technician, target: drag && drag.lane === li }" role="group" :aria-label="r.technician?.name ?? 'Unassigned'">
      <div class="lane-head">
        <span class="avatar">{{ r.technician ? initials(r.technician.name) : '?' }}</span>
        <div>
          <strong>{{ r.technician?.name ?? 'Unassigned' }}</strong>
          <small v-if="r.technician">{{ (r.booked / 60).toFixed(1).replace('.0', '') }} h booked · {{ r.jobs.length }} jobs</small>
          <small v-else>{{ r.jobs.length ? `${r.jobs.length} waiting for a technician` : 'Nothing waiting' }}</small>
        </div>
      </div>
      <div class="track" :style="{ height: `${r.height * 62 + 10}px` }">
        <span v-for="h in ticks" :key="h" class="grid" :style="{ left: `${((h - hours.from) / (hours.to - hours.from)) * 100}%` }" />
        <span v-if="nowLeft !== null" class="now" :style="{ left: `${nowLeft}%` }" aria-hidden="true" />
        <span v-if="drag && drag.lane === li" class="ghost" :style="{ left: `${pct(drag.mins)}%`, width: `${pct(drag.mins + drag.minutes) - pct(drag.mins)}%` }" aria-hidden="true">
          {{ hm(drag.mins) }}–{{ hm(drag.mins + drag.minutes) }}
        </span>
        <button
          v-for="p in r.placed"
          :key="p.job.id"
          type="button"
          class="block"
          :class="[p.job.status, { overdue: isOverdue(p.job), urgent: p.job.priority === 'urgent', selected: p.job.id === selectedId, lifted: drag?.id === p.job.id, movable: p.job.status === 'scheduled' }]"
          :style="{ left: `${p.left}%`, width: `${p.width}%`, top: `${p.row * 62 + 5}px`, transform: drag?.id === p.job.id ? `translate(${drag.dx}px, ${drag.dy}px)` : undefined }"
          :data-testid="`job-${p.job.id}`"
          :title="`${p.job.title} · ${clock(p.job.scheduledStart)}–${clock(p.job.scheduledEnd)} · ${STATUS_LABEL[p.job.status]}`"
          @click="!suppressClick && emit('select', p.job.id)"
          @pointerdown="down($event, p.job, li)"
          @pointermove="move"
          @pointerup="up"
          @pointercancel="up"
        >
          <span class="b-title"><span v-if="p.job.priority === 'urgent'" class="dot" aria-label="Urgent" />{{ p.job.title }}</span>
          <span class="b-meta">{{ clock(p.job.scheduledStart) }} · {{ p.job.customer.name }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.timeline { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; overflow-x: auto; box-shadow: 0 1px 3px rgb(16 24 40 / 6%); }
.axis, .lane { display: grid; grid-template-columns: 210px minmax(760px, 1fr); }
.axis { position: sticky; top: 0; background: #fbfcfe; border-bottom: 1px solid var(--line); z-index: 2; }
.axis .track { height: 32px; }
.lane { border-bottom: 1px solid var(--line); }
.lane:last-child { border-bottom: 0; }
.lane.unassigned { background: #fffaf2; }
.lane-head { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-right: 1px solid var(--line); }
.lane-head strong { display: block; font-size: 14px; }
.lane-head small { color: var(--muted); font-size: 12px; }
.avatar { flex: none; width: 32px; height: 32px; border-radius: 50%; background: var(--brand); color: #fff; display: grid; place-items: center; font-size: 12px; font-weight: 700; }
.unassigned .avatar { background: #f79009; }
.track { position: relative; margin: 0 14px; }
.tick { position: absolute; top: 9px; transform: translateX(-50%); font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; }
.grid { position: absolute; top: 0; bottom: 0; width: 1px; background: #eef1f6; }
.now { position: absolute; top: 0; bottom: 0; width: 2px; background: #f04438; z-index: 1; }
.now::before { content: ''; position: absolute; top: -3px; left: -3px; width: 8px; height: 8px; border-radius: 50%; background: #f04438; }
.block { position: absolute; height: 54px; padding: 6px 9px; text-align: left; border: 1px solid #c7d7fe; border-left: 4px solid var(--brand); background: #eef4ff;
  border-radius: 9px; overflow: hidden; display: flex; flex-direction: column; gap: 2px; z-index: 1; transition: box-shadow .15s, transform .05s;
  container-type: inline-size; }
.block:hover { box-shadow: 0 4px 14px rgb(16 24 40 / 14%); z-index: 3; }
.block.selected { outline: 2px solid var(--text); outline-offset: 1px; z-index: 3; }
.block.movable { cursor: grab; touch-action: none; }
.block.lifted { z-index: 6; cursor: grabbing; box-shadow: 0 14px 30px rgb(16 24 40 / 25%); opacity: .92; transition: none; }
.dragging .block:not(.lifted) { pointer-events: none; }
.lane.target { background: #f5f8ff; }
.ghost { position: absolute; top: 5px; height: 54px; border: 2px dashed var(--brand); border-radius: 9px; background: rgb(37 99 235 / 8%); color: var(--brand); font-size: 12px; font-weight: 700;
  display: grid; place-items: center; z-index: 2; font-variant-numeric: tabular-nums; }
@media (prefers-reduced-motion: reduce) { .block { transition: none; } }
.block.en_route { background: #f4f3ff; border-color: #d9d6fe; border-left-color: #7a5af8; }
.block.in_progress { background: #fffaeb; border-color: #fedf89; border-left-color: #f79009; }
.block.done { background: #ecfdf3; border-color: #abefc6; border-left-color: #12805c; }
.block.cancelled { background: #f9fafb; border-color: #eaecf0; border-left-color: #98a2b3; opacity: .7; text-decoration: line-through; }
.block.overdue { background: #fef3f2; border-color: #fda29b; border-left-color: #d92d20; }
.b-title { font-size: 12.5px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; }
.b-meta { font-size: 11.5px; color: #475467; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* Short jobs: the title gets both lines, the rest is in the tooltip. */
@container (max-width: 120px) {
  .b-title { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; line-height: 1.25; }
  .b-meta { display: none; }
}
.dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: #d92d20; margin-right: 5px; vertical-align: 1px; }
</style>
