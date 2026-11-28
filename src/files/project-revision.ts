import { checkOperation, FSError, type OperationOptions } from '@nestos/vfs-core';

export interface ProjectFileBinding {
    id: string;
    revision?: number;
    readOnly: boolean;
    recover?: (revision: number, options: OperationOptions) => Promise<number>;
}

export class ProjectFileRevision {
    private revision: number | undefined;
    private pending?: Promise<void>;

    constructor(private readonly binding: ProjectFileBinding, private readonly signal: AbortSignal) {
        this.revision = binding.revision;
    }

    apply(headers: Headers): void {
        headers.set('x-fsagent-project', this.binding.id);
        headers.set('x-fsagent-project-revision', String(this.revision));
        headers.set('x-fsagent-project-readonly', String(this.binding.readOnly));
    }

    async recover(route: string, init: RequestInit, code: string | undefined, signal: AbortSignal): Promise<boolean> {
        const verify = this.binding.recover, current = this.revision;
        const path = route.split('?')[0];
        const read = init.method === 'POST' ? /^v1\/fs\/[^/]+\/stat$/.test(path)
            : (!init.method || init.method === 'GET') && /^v1\/fs\/[^/]+\/(entries|content)$/.test(path);
        if (!verify || !current || !read || code !== 'PROJECT_REVISION_CHANGED') return false;
        checkOperation({signal});
        const headers = new Headers(init.headers);
        if (headers.get('x-fsagent-project-revision') === String(current)) {
            this.pending ??= verify(current, {signal: this.signal, timeoutMs: 2000}).then(next => {
                if (!Number.isSafeInteger(next) || next <= current)
                    throw new FSError('ECONFLICT', 'Remote file binding revision did not advance');
                this.revision = next;
            }).finally(() => { this.pending = undefined; });
            await waitForRevision(this.pending, signal);
        }
        checkOperation({signal});
        this.apply(headers);
        init.headers = headers;
        return true;
    }
}

function waitForRevision(pending: Promise<void>, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        const abort = () => {
            signal.removeEventListener('abort', abort);
            try { checkOperation({signal}); } catch (error) { reject(error); }
        };
        signal.addEventListener('abort', abort, {once: true});
        if (signal.aborted) abort();
        void pending.then(
            () => { signal.removeEventListener('abort', abort); resolve(); },
            error => { signal.removeEventListener('abort', abort); reject(error); },
        );
    });
}
