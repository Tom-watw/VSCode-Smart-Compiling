// Only the latest pending shortcut may start. Active jobs clean up before handoff.
export class JobQueue {
    private active?: AbortController;
    private tail: Promise<void> = Promise.resolve();

    stop() {
        this.active?.abort();
        return this.tail;
    }

    submit(job: (signal: AbortSignal) => Promise<void>) {
        this.active?.abort();
        const controller = this.active = new AbortController();
        const result = this.tail.then(async () => {
            if (!controller.signal.aborted) await job(controller.signal);
        });
        this.tail = result.catch(() => {}).finally(() => {
            if (this.active === controller) this.active = undefined;
        });
        return result;
    }
}
