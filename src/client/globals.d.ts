interface FacebookLoginResponse {
  authResponse?: {
    code?: string;
    accessToken?: string;
  };
  status?: string;
}

interface FacebookSdk {
  init: (params: {
    appId: string;
    autoLogAppEvents?: boolean;
    xfbml?: boolean;
    version: string;
  }) => void;
  login: (
    callback: (response: FacebookLoginResponse) => void,
    options?: Record<string, unknown>,
  ) => void;
}

interface StripeElementHandle {
  mount: (target: string | HTMLElement) => void;
  unmount?: () => void;
  destroy?: () => void;
}

interface StripeCheckoutSdk {
  createPaymentElement: () => StripeElementHandle;
  loadActions: () => Promise<{
    type?: string;
    error?: { message?: string };
    actions?: {
      confirm: (options?: {
        redirect?: string;
      }) => Promise<{ type?: string; error?: { message?: string } }>;
    };
  }>;
}

interface StripeElementsInstance {
  create: (type: 'payment', options?: Record<string, unknown>) => StripeElementHandle;
}

interface StripeJsInstance {
  initCheckoutElementsSdk: (options: {
    clientSecret: string;
    elementsOptions?: Record<string, unknown>;
  }) => Promise<StripeCheckoutSdk>;
  elements: (options: {
    clientSecret: string;
    appearance?: Record<string, unknown>;
    locale?: string;
  }) => StripeElementsInstance;
  confirmSetup: (options: {
    elements: StripeElementsInstance;
    redirect?: string;
    confirmParams?: { return_url: string };
  }) => Promise<{ error?: { message?: string }; setupIntent?: { id?: string } }>;
}

type StripeJsFactory = (publishableKey: string) => StripeJsInstance;

declare global {
  // Stubs mínimos apenas para imports `import type` de módulos compartilhados em src/shared/
  // sem poluir o escopo DOM do browser com @cloudflare/workers-types (HTMLRewriter.Element, etc.).
  interface D1Database {
    prepare(query: string): {
      bind(...values: unknown[]): {
        first<T = unknown>(colName?: string): Promise<T | null>;
        all<T = unknown>(): Promise<{ results: T[] }>;
        run(): Promise<{ success: boolean; meta: { changes: number; last_row_id?: number } }>;
      };
      first<T = unknown>(colName?: string): Promise<T | null>;
      all<T = unknown>(): Promise<{ results: T[] }>;
      run(): Promise<{ success: boolean; meta: { changes: number; last_row_id?: number } }>;
    };
    batch<T = unknown>(
      statements: unknown[],
    ): Promise<Array<{ results: T[]; meta: { changes: number; last_row_id?: number } }>>;
  }
  interface KVNamespace {}
  interface Queue<Body = unknown> {
    send(body: Body): Promise<void>;
  }
  interface R2Bucket {}
  interface Ai {}
  interface Fetcher {}

  interface HTMLElement {
    value?: string;
    disabled?: boolean;
    checked?: boolean;
    href?: string;
    readOnly?: boolean;
    required?: boolean;
    placeholder?: string;
    reportValidity?: () => boolean;
    pause?: () => void;
    play?: () => Promise<void>;
    paused?: boolean;
    src?: string;
    open?: boolean;
    options?: HTMLOptionsCollection;
    elements?: HTMLFormControlsCollection;
    files?: FileList | null;
    min?: string;
  }

  interface Element {
    currentTime?: number;
    duration?: number;
    value?: string;
    checked?: boolean;
    disabled?: boolean;
    dataset?: DOMStringMap;
    focus?: (options?: FocusOptions) => void;
    open?: boolean;
    hidden?: boolean | 'until-found';
    style?: CSSStyleDeclaration;
  }

  interface EventTarget {
    closest?: <E extends Element = Element>(selector: string) => E | null;
    matches?: (selector: string) => boolean;
    classList?: DOMTokenList;
    nextElementSibling?: Element | null;
  }

  interface Window {
    FB?: FacebookSdk;
    Stripe?: StripeJsFactory;
    /** Presente só nos testes (happy-dom): o painel não chama `init()` sozinho ali. */
    happyDOM?: unknown;
  }

  let FB: FacebookSdk | undefined;
}

export type {
  FacebookLoginResponse,
  FacebookSdk,
  StripeCheckoutSdk,
  StripeElementHandle,
  StripeElementsInstance,
  StripeJsFactory,
  StripeJsInstance,
};
