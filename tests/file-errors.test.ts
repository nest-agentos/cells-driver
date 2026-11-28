import {expect, it, vi} from 'vitest';
import {responseError} from '../src/files/transport/errors';
import {HttpTransport} from '../src/files/transport';
it('preserves safe server failure codes without changing the VFS error vocabulary', async () => {
    const error = await responseError(new Response(JSON.stringify({code: 'METADATA_IO'}), {status: 500}));
    expect(error).toMatchObject({code: 'EIO', remoteCode: 'METADATA_IO', status: 500});
    expect(error.message).toContain('METADATA_IO');
    const unsafe = await responseError(new Response(JSON.stringify({code: 'private response content'}), {status: 500}));
    expect(unsafe.message).not.toContain('private response content');
});

it('keeps unrelated conflicts and file mutations outside revision recovery', async () => {
    const recover = vi.fn(async () => 2);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({code: 'EBUSY'}, {status: 409}))
        .mockResolvedValueOnce(Response.json({code: 'PROJECT_REVISION_CHANGED', outcome: 'not-committed'}, {status: 409}));
    const transport = new HttpTransport({endpoint: 'https://files.test', credential: () => 'test', fetch,
        projectBinding: {id: 'native', revision: 1, readOnly: false, recover}});
    try {
        await expect(transport.json('v1/fs/docs/entries')).rejects.toMatchObject({code: 'EBUSY'});
        await expect(transport.mutate('v1/fs/docs/content', {method: 'PUT'}, 'v1/fs/docs/operations'))
            .rejects.toMatchObject({outcome: 'not-committed'});
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(recover).not.toHaveBeenCalled();
    } finally { transport.close(); }
});
