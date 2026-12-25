/** The signals that stop the API: a container's stop, and Ctrl-C. */
export const SHUTDOWN_SIGNALS: NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];

/** Under the ten seconds `docker stop` allows before it kills. */
const SHUTDOWN_DEADLINE_MS = 8_000;

/**
 * Exits the process when a stop outlasts its deadline. Closing a queue's
 * worker waits for the job it runs, however long that is: such a job is cut,
 * and BullMQ hands it to another worker once its lock lapses.
 */
export function exitWhenShutdownStalls(onStall: (deadlineMs: number) => void): void {
  for (const signal of SHUTDOWN_SIGNALS) {
    process.once(signal, () => {
      setTimeout(() => {
        onStall(SHUTDOWN_DEADLINE_MS);
        process.exit(1);
      }, SHUTDOWN_DEADLINE_MS).unref();
    });
  }
}
