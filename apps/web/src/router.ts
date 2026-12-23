import { createRouter, createWebHistory } from 'vue-router';
import { token } from './api';

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/', component: () => import('./views/ScheduleView.vue') },
    { path: '/search', component: () => import('./views/SearchView.vue') },
    { path: '/customers/:id?', component: () => import('./views/CustomersView.vue') },
    { path: '/reports', component: () => import('./views/ReportsView.vue') },
    { path: '/sign-in', component: () => import('./views/SignInView.vue') },
  ],
});

router.beforeEach((to) => (to.path !== '/sign-in' && !token.get() ? '/sign-in' : true));
