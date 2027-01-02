import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import JobDrawer from '../src/components/JobDrawer.vue';
import type { Availability, Job } from '../src/api';

const base: Job = {
  id: 'j1',
  title: 'Boiler service',
  notes: 'Side door',
  status: 'scheduled',
  scheduledStart: '2026-12-10T09:00:00Z',
  scheduledEnd: '2026-12-10T10:30:00Z',
  durationMinutes: 90,
  overdue: false,
  priority: 'urgent',
  version: 1,
  customer: { id: 'c1', name: 'Greenway Bakery', address: '12 Mill Lane, Leeds' },
  technician: null,
};
const who: Availability[] = [
  { technician: { id: 't2', name: 'Ben Kowalski', skills: ['heat pumps'] }, free: true, conflict: null },
  { technician: { id: 't1', name: 'Ana Ortiz', skills: ['boilers'] }, free: false, conflict: 'No hot water' },
];
const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }] });

async function drawer(job: Job = base) {
  const w = mount(JobDrawer, {
    props: { job, events: [{ id: '1', kind: 'created', message: 'Job booked', at: '2026-12-08T15:00:00Z', by: 'Dispatch desk' }], availability: async () => who },
    global: { plugins: [router] },
  });
  await new Promise((r) => setTimeout(r, 0));
  return w;
}

describe('JobDrawer', () => {
  it('shows the job, its history, and who is free or busy', async () => {
    const w = await drawer();
    expect(w.text()).toContain('Boiler service');
    expect(w.text()).toContain('Urgent');
    expect(w.text()).toContain('Greenway Bakery');
    expect(w.text()).toContain('Job booked');
    expect(w.text()).toContain('Busy: No hot water');
    const assign = w.findAll('.who button');
    expect(assign).toHaveLength(1);
    await assign[0]!.trigger('click');
    expect(w.emitted('assign')).toEqual([['t2']]);
  });

  it('offers the next steps and sends notes', async () => {
    const w = await drawer({ ...base, technician: { id: 't2', name: 'Ben Kowalski' } });
    expect(w.findAll('.actions button').map((b) => b.text())).toEqual(['On the way', 'Cancel job']);
    const nobody = await drawer();
    expect(nobody.findAll('.actions button').map((b) => b.text())).toEqual(['Cancel job']);
    await w.findAll('.actions button')[0]!.trigger('click');
    expect(w.emitted('status')).toEqual([['en_route']]);
    await w.find('.note input').setValue('Customer will be out until 10');
    await w.find('.note').trigger('submit');
    expect(w.emitted('note')).toEqual([['Customer will be out until 10']]);
  });

  it('flags an open job past its end', async () => {
    const w = await drawer({ ...base, status: 'in_progress' });
    expect(w.find('.flag').text()).toContain('Still open after its planned end');
  });

  it('offers nothing to change once a job is done, late or not', async () => {
    const w = await drawer({ ...base, status: 'done', overdue: true });
    expect(w.find('.flag').exists()).toBe(false);
    expect(w.find('.actions').exists()).toBe(false);
    expect(w.find('.move').exists()).toBe(false);
  });
});
