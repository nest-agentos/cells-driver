import {describe, expect, it, vi} from 'vitest';
import {CellsProjectClient, type RemoteProject} from '../src/projects';

const project: RemoteProject = {id:'p', name:'Project', alias:'root', path:'p', access:'ro', revision:3, mounts:[]};

describe('project path resolution', () => {
    it('uses the current project revision and validates the response', async () => {
        const call = vi.fn().mockResolvedValue({path:'src/file.rs', revision:3, specificity:10, kind:'workspace', project});
        const client = new CellsProjectClient({call, metadata:async () => ({projectPathResolution:2}), close:vi.fn()});
        await expect(client.resolvePath(project, '/workspace/src/file.rs')).resolves.toMatchObject({path:'src/file.rs', revision:3, specificity:10, kind:'workspace', project});
        expect(call).toHaveBeenCalledWith('project_resolve_path', {projectId:'p', revision:3, path:'/workspace/src/file.rs', requestId: expect.any(String)}, undefined);
        for (const path of ['../escape', '/absolute', 'src//file', 'src/./file', 'src\\..\\escape', 'bad\0path']) {
            call.mockResolvedValueOnce({path, revision:3, specificity:10, kind:'workspace', project});
            await expect(client.resolvePath(project, '/workspace/file')).rejects.toMatchObject({code:'EIO'});
        }
        call.mockResolvedValueOnce({path:'file', revision:3, specificity:10, kind:'workspace', project:{...project, revision:4}});
        await expect(client.resolvePath(project, '/workspace/file')).rejects.toMatchObject({code:'EIO'});
        call.mockResolvedValueOnce({path:'file', revision:2, specificity:10, kind:'workspace', project});
        await expect(client.resolvePath(project, '/workspace/file')).rejects.toMatchObject({code:'EIO'});
    });
    it('reads the current binding for version 1 nodes', async () => {
        const call = vi.fn().mockResolvedValueOnce({path:'file.rs', revision:3, specificity:10, kind:'workspace'}).mockResolvedValueOnce({project});
        const client = new CellsProjectClient({call,metadata:async () => ({projectPathResolution:1}),close:vi.fn()});
        await expect(client.resolvePath(project, '/workspace/file.rs')).resolves.toMatchObject({path:'file.rs',project});
        expect(call).toHaveBeenCalledTimes(2); expect(call).toHaveBeenLastCalledWith('project_read',{projectId:'p'},undefined);
    });
    it('does not call unsupported nodes', async () => {
        const call = vi.fn();
        const client = new CellsProjectClient({call, metadata:async () => ({}), close:vi.fn()});
        await expect(client.resolvePath(project, '/workspace/file')).rejects.toMatchObject({code:'ECAPABILITY'});
        expect(call).not.toHaveBeenCalled();
    });
});
