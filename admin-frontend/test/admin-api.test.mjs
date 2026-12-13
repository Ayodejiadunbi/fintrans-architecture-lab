import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAdminApi } from '../src/api.mjs';
import { applications, modules, permitted } from '../src/navigation.mjs';

const token = 'fta_' + 'x'.repeat(43);
test('keeps the staff bearer in memory and discards a stale result after sign-out', async () => {
    const requests = [];
    let resolveRead;
    const api = createAdminApi(async (path, options) => {
        requests.push([path, options]);
        if (path.endsWith('/session') && options.method === 'POST') return Response.json({token});
        if (path.endsWith('/session') && options.method === 'GET') return Response.json({staff:{id:'staff-fixture'}});
        if (options.method === 'DELETE') return new Response(null,{status:204});
        if (path.endsWith('/customers')) return new Promise(resolve => { resolveRead = resolve; });
        return Response.json({});
    });
    assert.equal((await api.signIn({})).id,'staff-fixture');
    const read = api.get('/customers');
    await api.signOut();
    resolveRead(Response.json({items:[{id:'private-fixture'}]}));
    await assert.rejects(read,{name:'AbortError'});
    await api.get('/health');
    assert.equal(requests[0][1].headers.Authorization,undefined);
    assert.equal(requests[1][1].headers.Authorization,'Bearer '+token);
    assert.equal(requests[4][1].headers.Authorization,undefined);
    assert.ok(requests.every(([,options]) => options.credentials === 'omit'));
});
test('lists all products in order and filters restricted module links', () => {
    assert.deepEqual(applications, ['FinTrans Banking','FinTrans Connect','FinTrans Express','FinTrans Global Finance',
        'FinTrans Pay','FinTrans Cards','FinTrans Insights','FinTrans AI']);
    assert.equal(modules.length,18);
    assert.deepEqual(modules.filter(item => !item.planned && permitted(['customers.read'],item)).map(item=>item.id),
        ['overview','customers']);
});
