import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rename, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadCalendarRelease, validateCalendarRelease } from '../src/services/welcome-calendar.mjs';

const today = '2026-12-11';
const release = {
    version: 'synthetic-v1', reviewedOn: '2026-12-01', reviewBy: '2027-01-01',
    sources: { fixture: 'https://example.invalid/calendar' },
    events: [{ id: 'example', date: '2026-12-25', country: 'GB', regions: [], category: 'public', source: 'fixture' }]
};

test('requires dated review, provenance, valid dates and consistent subdivision codes', () => {
    assert.equal(validateCalendarRelease(release, today), release);
    assert.equal(validateCalendarRelease(release, '2027-01-01'), null);
    assert.equal(validateCalendarRelease({ ...release, reviewedOn: '2027-08-01' }, today), null);
    for (const change of [{ date: '2026-02-30' }, { source: 'unknown' }, { regions: ['FR-59'] }, { source: {} }]) {
        assert.equal(validateCalendarRelease({ ...release, events: [{ ...release.events[0], ...change }] }, today), null);
    }
    assert.equal(validateCalendarRelease({ ...release, events: [...release.events, ...release.events] }, today), null);
});

test('reads a newly replaced release without an application restart and falls back on missing or invalid data', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'welcome-calendar-'));
    try {
        const path = join(directory, 'calendar.json');
        assert.equal(await loadCalendarRelease(path, today), null);
        await writeFile(path, JSON.stringify(release));
        assert.equal((await loadCalendarRelease(path, today)).version, 'synthetic-v1');
        await writeFile(path + '.new', JSON.stringify({ ...release, version: 'synthetic-v2' }));
        await rename(path + '.new', path);
        assert.equal((await loadCalendarRelease(path, today)).version, 'synthetic-v2');
        await writeFile(path, '{');
        assert.equal(await loadCalendarRelease(path, today), null);
    } finally { await rm(directory, { recursive: true }); }
});

test('the verified frontend snapshot can be packaged with per-event provenance', async () => {
    const snapshot = JSON.parse(await readFile(new URL('../../frontend/src/celebrations.json', import.meta.url), 'utf8'));
    const candidate = { ...snapshot, reviewedOn: today, reviewBy: '2027-12-11' };
    assert.equal(validateCalendarRelease(candidate, today), candidate);
    assert.equal(candidate.events.length, 307);
    assert.deepEqual([...new Set(candidate.events.map(event => event.country))].sort(),
        ['BL', 'FR', 'GB', 'GF', 'GP', 'MF', 'MQ', 'NC', 'PF', 'PM', 'RE', 'WF', 'YT']);
});
