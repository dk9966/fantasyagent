export type Pending<T> = {
  /** Set when another caller arrives mid-run. The newest task is the one that lands. */
  again: (() => Promise<T>) | null;
  done: Promise<T>;
};

/**
 * One run per key. A call that arrives while a run is in progress waits for
 * one more run, started after the current one finishes, and every waiter gets
 * that later result. An older read cannot finish last.
 */
export function runLatest<T>(runs: Map<string, Pending<T>>, key: string, task: () => Promise<T>): Promise<T> {
  const current = runs.get(key);
  if (current) {
    current.again = task;
    return current.done;
  }

  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const done = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const flight: Pending<T> = { again: null, done };
  runs.set(key, flight);

  const step = (run: () => Promise<T>) => {
    flight.again = null;
    Promise.resolve()
      .then(run)
      .then(
        (value) => {
          if (flight.again) {
            step(flight.again);
            return;
          }
          if (runs.get(key) === flight) runs.delete(key);
          resolve(value);
        },
        (error: unknown) => {
          if (flight.again) {
            step(flight.again);
            return;
          }
          if (runs.get(key) === flight) runs.delete(key);
          reject(error);
        },
      );
  };

  step(task);
  return done;
}
