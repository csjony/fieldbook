import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import JobCard from '../src/components/JobCard.vue';
import type { Job } from '../src/api';

const base: Job = {
  id: 'j1',
  title: 'Boiler service',
  notes: '',
  status: 'scheduled',
  scheduledStart: '2026-12-10T09:00:00Z',
  scheduledEnd: '2026-12-10T10:30:00Z',
  durationMinutes: 90,
  overdue: false,
  version: 1,
  customer: { id: 'c1', name: 'Greenway Bakery', address: '12 Mill Lane, Leeds' },
  technician: null,
};
const techs = [{ id: 't1', name: 'Ana Ortiz' }];

describe('JobCard', () => {
  it('shows the job and offers the next steps', async () => {
    const w = mount(JobCard, { props: { job: base, technicians: techs } });
    expect(w.text()).toContain('Boiler service');
    expect(w.text()).toContain('Greenway Bakery, 12 Mill Lane, Leeds');
    const buttons = w.findAll('button').map((b) => b.text());
    expect(buttons).toEqual(['On the way', 'Cancel']);
    await w.findAll('button')[0]!.trigger('click');
    expect(w.emitted('status')).toEqual([['en_route']]);
  });

  it('assigns a technician from the menu', async () => {
    const w = mount(JobCard, { props: { job: base, technicians: techs } });
    await w.find('select').setValue('t1');
    expect(w.emitted('assign')).toEqual([['t1']]);
  });

  it('flags an overdue job and hides actions once it is done', () => {
    const w = mount(JobCard, { props: { job: { ...base, status: 'done', overdue: true }, technicians: techs } });
    expect(w.find('[role="status"]').text()).toContain('Overdue');
    expect(w.findAll('button')).toHaveLength(0);
    expect(w.find('select').exists()).toBe(false);
  });
});
