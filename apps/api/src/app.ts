import { GraphQLError } from 'graphql';
import { createYoga, maskError, type Plugin } from 'graphql-yoga';
import { sessionFromHeader } from './auth.js';
import type { Db } from './db.js';
import { publicError } from './errors.js';
import { maxDepth } from './depth.js';
import { buildSchema, createLoaders, type Context } from './schema.js';
import type { JobSearch } from './search.js';

const limitDepth: Plugin = { onValidate: ({ addValidationRule }) => addValidationRule(maxDepth(5)) };

export function createApp(deps: { db: Db; search: JobSearch | null; dev?: boolean }) {
  return createYoga<object, Context>({
    schema: buildSchema(),
    graphqlEndpoint: '/graphql',
    // The web app is served from the same address, so no other site needs to call this one.
    cors: false,
    graphiql: deps.dev ?? false,
    landingPage: false,
    plugins: [limitDepth],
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
    context: async ({ request }) => {
      const session = await sessionFromHeader(deps.db, request.headers.get('authorization'));
      return { db: deps.db, search: deps.search, session, loaders: createLoaders(deps.db, session) };
    },
  });
}
