/** Share the outgoing connection budget among tasks in one Worker invocation. */
export function createRequestLimiter(capacity = 5) {
  const waiters: (() => void)[] = [];
  let available = capacity;
  async function run<T>(task: () => Promise<T>): Promise<T> {
    if (available > 0) available--;
    else await new Promise<void>((resolve) => waiters.push(resolve));
    try {
      return await task();
    } finally {
      const next = waiters.shift();
      if (next) next();
      else available++;
    }
  }
  return {
    run,
    request: (url: string, init: RequestInit) =>
      run(() => {
        init.signal?.throwIfAborted();
        return fetch(url, init);
      }),
  };
}
