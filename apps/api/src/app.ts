import { GraphQLError } from 'graphql';
import { createYoga, maskError } from 'graphql-yoga';
import { tenantFromHeader } from './auth.js';
import type { Db } from './db.js';
import { publicError } from './errors.js';
import { buildSchema, type Context } from './schema.js';
import type { JobSearch } from './search.js';
import type { Lifecycle } from './temporal/lifecycle.js';

export function createApp(deps: { db: Db; search: JobSearch | null; lifecycle: Lifecycle }) {
  return createYoga<object, Context>({
    schema: buildSchema(),
    graphqlEndpoint: '/graphql',
    maskedErrors: {
      maskError(error, message, isDev) {
        const app = publicError(error);
        if (!app) return maskError(error, message, isDev);
        // Build the client error with the executor's own GraphQLError class so
        // location and path are kept.
        const located = error as GraphQLError;
        const Ctor = (located?.constructor ?? GraphQLError) as typeof GraphQLError;
        return new Ctor(app.message, {
          nodes: located.nodes,
          path: located.path,
          extensions: { code: app.code, ...(app.code === 'UNAUTHENTICATED' ? { http: { status: 401 } } : {}) },
        });
      },
    },
    context: async ({ request }) => ({
      db: deps.db,
      search: deps.search,
      lifecycle: deps.lifecycle,
      tenant: await tenantFromHeader(deps.db, request.headers.get('authorization')),
    }),
  });
}
