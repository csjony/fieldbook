/// <reference types="vite/client" />
declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<object, object, unknown>;
  export default component;
}

interface ImportMetaEnv {
  /** "1" in the in-browser demo build. */
  readonly VITE_DEMO?: string;
  /** API token offered on the sign-in page of the demo build. */
  readonly VITE_DEMO_TOKEN?: string;
}
