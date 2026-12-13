type Waiter = {
  owner: () => boolean;
  start: () => void;
};

export function createSlots(limit: number) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("并发上限必须为正整数");
  const waiting = new Set<Waiter>();
  let active = 0;
  let peak = 0;

  function dispatch() {
    while (active < limit && waiting.size) {
      const next = [...waiting].find(item => item.owner()) ?? waiting.values().next().value!;
      waiting.delete(next);
      active++;
      peak = Math.max(peak, active);
      next.start();
    }
  }

  async function withSlot<T>(owner: () => boolean, signal: AbortSignal, run: () => Promise<T>) {
    signal.throwIfAborted();
    await new Promise<void>((start, reject) => {
      const waiter: Waiter = {
        owner,
        start() {
          signal.removeEventListener("abort", cancel);
          start();
        },
      };
      function cancel() {
        waiting.delete(waiter);
        reject(signal.reason);
      }
      signal.addEventListener("abort", cancel, { once: true });
      waiting.add(waiter);
      dispatch();
    });
    try {
      signal.throwIfAborted();
      // 超时后释放本地名额。外部适配器同时收到 signal 以停止实际工作。
      return await new Promise<T>((resolve, reject) => {
        function cancel() { reject(signal.reason); }
        signal.addEventListener("abort", cancel, { once: true });
        Promise.resolve().then(() => {
          signal.throwIfAborted();
          return run();
        }).then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
      });
    } finally {
      active--;
      dispatch();
    }
  }
  return Object.assign(withSlot, { stats: () => ({ limit, active, waiting: waiting.size, peak }) });
}
