import {validateExecutionRecovery} from './execution-recovery';
import {terminalTurn} from './history-completion';
import { FSError } from '@nestos/vfs-core';
import {validateMetrics} from './metrics';
import { validateUsage } from './usage';
import {validateWriterLock} from './writer-lock';
import type { HarnessEvents, HarnessExecutedModel, HarnessHistory, HarnessPage, HarnessProfile, HarnessReceipt, HarnessSession } from './contracts';

function record(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
    return value as Record<string, unknown>;
}
function invalid() { return new FSError('EIO', 'Invalid harness response'); }
function sessionTime(value: unknown): number | null {
    const time = typeof value === 'number' ? value >= 1_000_000_000 && value < 100_000_000_000 ? value * 1000 : value
        : typeof value === 'string' ? Date.parse(value) : NaN;
    return Number.isFinite(time) && time > 0 && time <= 8_640_000_000_000_000 ? time : null;
}
function readSessionMetrics(value: unknown) {
    if (value === undefined) return;
    try {return validateMetrics(value);} catch {
        try {console.warn('[Harness] Optional session metrics unavailable', {operation: 'harness.metrics', stage: 'decode-session', code: 'HARNESS_METRICS_INVALID'});} catch { /* Optional diagnostics cannot block history. */ }
        return undefined;
    }
}
function modelIdentifier(value: unknown): string | undefined {
    return typeof value === 'string' && /^[A-Za-z0-9._:/@+\-]{1,256}$/.test(value) ? value : undefined;
}
function readExecutedModel(value: unknown, sessionId: string): HarnessExecutedModel | undefined {
    if (value == null) return;
    const started = Date.now(), model = value as Partial<HarnessExecutedModel>;
    const modelId = modelIdentifier(model.modelId);
    if (modelId) return {modelId, reasoningEffort: modelIdentifier(model.reasoningEffort), providerId: modelIdentifier(model.providerId)};
    try {console.warn('[Harness] Invalid execution model', {operation: 'harness.history.read', sessionId, stage: 'decode-executed-model',
        result: 'failure', code: 'HARNESS_EXECUTED_MODEL_INVALID', durationMs: Date.now() - started});} catch { /* Optional metadata cannot block history. */ }
}
export function validateSession(value: unknown): HarnessSession {
    const v = record(value);
    if (typeof v.id !== 'string' || !v.id || typeof v.title !== 'string' || typeof v.resumable !== 'boolean'
        || !(v.cwd === null || typeof v.cwd === 'string') || !(v.status === null || typeof v.status === 'string')
        || !(v.updatedAt === null || (typeof v.updatedAt === 'number' && Number.isFinite(v.updatedAt)))
        || !(v.createdAt === undefined || v.createdAt === null || (typeof v.createdAt === 'number' && Number.isFinite(v.createdAt)))
        || !(v.parentSessionId === undefined || v.parentSessionId === null || typeof v.parentSessionId === 'string')
        || !(v.branchName === undefined || v.branchName === null || typeof v.branchName === 'string')
        || (v.forkable !== undefined && typeof v.forkable !== 'boolean')
        || (v.interruptible !== undefined && typeof v.interruptible !== 'boolean')
        || (v.loaded !== undefined && typeof v.loaded !== 'boolean')
        || (v.owned !== undefined && typeof v.owned !== 'boolean')
        || (v.archived !== undefined && typeof v.archived !== 'boolean')
        || (v.archiveAllowed !== undefined && typeof v.archiveAllowed !== 'boolean')
        || !(v.activeTurnId === undefined || v.activeTurnId === null || typeof v.activeTurnId === 'string')) throw invalid();
    const subagent = validateSubagent(v.subagent);
    if (v.statusDetails !== undefined && v.statusDetails !== null) {
        const status = record(v.statusDetails);
        if (typeof status.type !== 'string' || status.activeFlags !== undefined && (!Array.isArray(status.activeFlags)
            || status.activeFlags.some(flag => typeof flag !== 'string'))) throw invalid();
    }
    if (v.historyRevision !== undefined && (typeof v.historyRevision !== 'string' || !/^[a-f0-9]{64}$/.test(v.historyRevision))) throw invalid();
    if (v.lastTurnResult !== undefined && v.lastTurnResult !== null && !['completed', 'failed', 'cancelled'].includes(String(v.lastTurnResult))) throw invalid();
    const usage = v.usage === undefined ? undefined : validateUsage(v.usage, v.id as string);
    if (v.usageUnavailable !== undefined && typeof v.usageUnavailable !== 'boolean') throw invalid();
    const native = v.native && typeof v.native === 'object' ? v.native as Record<string, unknown> : {};
    return {...v, subagent, executedModel: readExecutedModel(v.executedModel, v.id), executionRecovery: validateExecutionRecovery(v.executionRecovery), usage, metrics: readSessionMetrics(v.metrics), writerLock: validateWriterLock(v.writerLock), title: sessionTitle(v.title, native),
        lastTurnResult: v.lastTurnResult ?? undefined,
        createdAt: sessionTime(v.createdAt ?? native.createdAt), updatedAt: sessionTime(v.updatedAt ?? native.updatedAt)} as unknown as HarnessSession;
}
export function validateSubagent(value: unknown): NonNullable<HarnessSession['subagent']> | undefined {
    if (value == null) return;
    const agent = record(value);
    if (typeof agent.parentSessionId !== 'string' || !agent.parentSessionId
        || !(agent.nickname === null || typeof agent.nickname === 'string')
        || !(agent.parentTitle === undefined || typeof agent.parentTitle === 'string')) throw invalid();
    return {parentSessionId: agent.parentSessionId, nickname: agent.nickname, parentTitle: agent.parentTitle};
}
function sessionTitle(reported: string, native: Record<string, unknown>): string {
    const name = typeof native.name === 'string' ? native.name.trim() : '';
    const preview = typeof native.preview === 'string' ? native.preview.trim() : '';
    const title = reported.trim() || name;
    // Older project drafts used a filesystem-safe UTC timestamp as the native name.
    if (title && (title !== name || !/^\d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}Z$/.test(name))) return title;
    if (!preview) return title;
    const line = [...preview.split(/\r?\n/, 1)[0]];
    return line.length > 160 ? line.slice(0, 159).join('') + '…' : line.join('');
}
export function validateProfiles(value: unknown): { epoch: string; profiles: HarnessProfile[] } {
    const v = record(value);
    if (typeof v.epoch !== 'string' || !v.epoch || !Array.isArray(v.profiles)) throw invalid();
    for (const profile of v.profiles) {
        const p = record(profile), caps = record(p.capabilities);
        if (p.contextId !== undefined && (typeof p.contextId !== 'string' || !p.contextId)
            || typeof p.id !== 'string' || !p.id || typeof p.kind !== 'string' || !p.kind || !Array.isArray(p.workspaces)
            || p.aliases !== undefined && (!Array.isArray(p.aliases) || p.aliases.length > 128 || p.aliases.some(alias => typeof alias !== 'string' || !alias))
            || p.workspaces.some(w => typeof record(w).id !== 'string')
            || (caps.fork !== undefined && typeof caps.fork !== 'boolean')
            || (caps.search !== undefined && typeof caps.search !== 'boolean')
            || ['sessionChannels', 'workingDirectory', 'executionRecovery', 'sessionDigest', 'historyWithoutUsage', 'metrics', 'freshMetrics', 'steer', 'models', 'slashCommands', 'commandQueries', 'commandOutputs', 'usage', 'checkpointFork', 'searchPrompts', 'searchKeywords', 'rename', 'archive', 'unarchive', 'delete', 'manageSessions'].some(key => caps[key] !== undefined && typeof caps[key] !== 'boolean')
            || caps.checkpointFork === true && caps.fork !== true
            || caps.commandQueries === true && caps.slashCommands !== true
            || caps.commandOutputs === true && caps.slashCommands !== true
            || caps.attachments !== undefined && (!Array.isArray(caps.attachments) || caps.attachments.length > 2 || caps.attachments.some(kind => !['text', 'image'].includes(String(kind))))
            || ['history','create','resume','interrupt','interactions'].some(key => typeof caps[key] !== 'boolean')) throw invalid();
    }
    return v as unknown as { epoch: string; profiles: HarnessProfile[] };
}
export function validatePage(value: unknown): HarnessPage {
    const v = record(value);
    if (!Array.isArray(v.sessions) || !(v.nextCursor === null || typeof v.nextCursor === 'string')) throw invalid();
    return {...v, sessions: v.sessions.map(validateSession)} as unknown as HarnessPage;
}
function validateHistoryRecovery(value: unknown): void {
    const v = record(value);
    for (const key of ['skippedRecords', 'skippedBytes', 'nulRecords', 'invalidJsonRecords', 'invalidRecordRecords', 'firstOffset', 'lastOffset']) {
        if (!Number.isSafeInteger(v[key]) || Number(v[key]) < 0) throw invalid();
    }
    if (Number(v.skippedRecords) < 1 || Number(v.skippedBytes) < Number(v.skippedRecords)
        || Number(v.firstOffset) > Number(v.lastOffset)
        || Number(v.nulRecords) + Number(v.invalidJsonRecords) + Number(v.invalidRecordRecords) !== v.skippedRecords) throw invalid();
}
export function validateHistory(value: unknown): HarnessHistory {
    const v = record(value), session = validateSession(v.session);
    if (v.recovery !== undefined) validateHistoryRecovery(v.recovery);
    if (!(v.turns === null || Array.isArray(v.turns)) || !(v.nextCursor === undefined || v.nextCursor === null || typeof v.nextCursor === 'string')) throw invalid();
    if (v.eventCursor !== undefined) {
        const cursor = record(v.eventCursor);
        if (!Number.isSafeInteger(cursor.after) || (cursor.after as number) < 0 || typeof cursor.eventEpoch !== 'string' || !cursor.eventEpoch) throw invalid();
    }
    for (const turn of v.turns ?? []) terminalTurn(turn);
    return {...v, session} as unknown as HarnessHistory;
}
export function validateEvents(value: unknown): HarnessEvents {
    const v = record(value);
    if (typeof v.epoch !== 'string' || !v.epoch || !Number.isSafeInteger(v.cursor) || (v.cursor as number) < 0 || typeof v.gap !== 'boolean'
        || !Array.isArray(v.events) || !Array.isArray(v.requests)) throw invalid();
    if (v.after !== undefined && (!Number.isSafeInteger(v.after) || (v.after as number) < 0 || (v.after as number) > (v.cursor as number))) throw invalid();
    let previous = 0;
    for (const event of v.events) {
        const e = record(event);
        if (!Number.isSafeInteger(e.seq) || (e.seq as number) <= previous || (e.seq as number) > (v.cursor as number)
            || (e.timestamp !== undefined && (typeof e.timestamp !== 'number' || !Number.isFinite(e.timestamp)))
            || typeof record(e.message).method !== 'string') throw invalid();
        previous = e.seq as number;
    }
    for (const request of v.requests) if (typeof record(request).method !== 'string') throw invalid();
    return v as unknown as HarnessEvents;
}
export function validateReceipt(value: unknown): HarnessReceipt {
    const v = record(value);
    if (typeof v.requestId !== 'string' || !['committed','not-committed','unknown'].includes(String(v.outcome))) throw invalid();
    return v as unknown as HarnessReceipt;
}

export {validateAttachments} from './attachments';

export function validateDeletedSessionIds(value: unknown, sessionId: string): string[] {
    if (!Array.isArray(value) || !value.includes(sessionId) || value.length > 16401
        || value.some(id => typeof id !== 'string' || !id || id.length > 512) || new Set(value).size !== value.length)
        throw new FSError('EIO', 'Invalid native deletion receipt');
    return value;
}
