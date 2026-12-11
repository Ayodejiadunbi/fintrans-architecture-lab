import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolveWelcome } from '../src/welcome-service.mjs';

const calendar = JSON.parse(readFileSync(new URL('../src/celebrations.json', import.meta.url), 'utf8'));
const pick = (time, profile = {}, deviceZone = 'UTC', data = calendar) =>
    resolveWelcome(profile, { now: new Date(time), deviceZone, calendar: data });

test('classifies all boundary minutes and midnight in the selected local time', () => {
    for (const [time, kind] of Object.entries({
        '00:00':'night','04:59':'night','05:00':'morning','11:59':'morning',
        '12:00':'afternoon','16:59':'afternoon','17:00':'evening','20:59':'evening','21:00':'night'
    })) assert.equal(pick('2026-01-08T' + time + 'Z').kind, kind);
    assert.equal(pick('2026-01-01T00:00:00Z', { zone: 'America/Los_Angeles' }).localDate, '2025-12-31');
    assert.equal(pick('2026-01-01T10:01:00Z', {}, 'Pacific/Kiritimati').localDate, '2026-01-02');
    assert.equal(pick('2026-07-10T00:00:00Z', {}, 'Asia/Kathmandu').kind, 'morning');
    assert.equal(pick('2026-01-08T17:00:00Z', { zone: 'Invalid/Zone' }).kind, 'evening');
});
test('handles spring and autumn daylight saving changes', () => {
    const zone = 'Europe/London';
    assert.equal(pick('2026-03-29T03:59:00Z', {}, zone).kind, 'night');
    assert.equal(pick('2026-03-29T04:00:00Z', {}, zone).kind, 'morning');
    assert.equal(pick('2026-10-25T04:59:00Z', {}, zone).kind, 'night');
    assert.equal(pick('2026-10-25T05:00:00Z', {}, zone).kind, 'morning');
    assert.equal(pick('2026-10-25T01:00:00Z', {}, zone).localDate, '2026-10-25');
});
test('prioritises opt-in personal dates and honours Unicode and locale', () => {
    const profile = { country: 'GB', cultural: true, birthday: true, birthdayDate: '12-25',
        anniversary: true, membershipDate: '2022-12-25', locale: 'fr', preferredName: '李 小龍', firstName: 'Noor' };
    const result = pick('2026-12-25T07:00:00Z', profile);
    assert.equal(result.greeting, 'Joyeux anniversaire');
    assert.equal(result.name, '李 小龍');
    assert.equal(pick('2026-12-25T07:00:00Z', {...profile, birthday: false }).kind, 'anniversary');
    assert.equal(pick('2026-12-25T07:00:00Z', {...profile, birthday: false, anniversary: false }).greeting, 'Joyeux Noël');
    assert.equal(pick('2026-12-25T07:00:00Z', {firstName: 'Ángel'}).name, 'Ángel');
    assert.equal(pick('2026-12-25T07:00:00Z').name, undefined);
});
test('matches verified movable, regional and annually dated events without assuming country or religion', () => {
    assert.equal(pick('2026-04-03T08:00:00Z', { country: 'GB', cultural: true }).kind, 'celebration');
    assert.equal(pick('2027-03-26T08:00:00Z', { country: 'GB', cultural: true }).kind, 'celebration');
    assert.equal(pick('2026-04-03T08:00:00Z', { country: 'GB', cultural: false }).kind, 'morning');
    assert.equal(pick('2026-01-02T08:00:00Z', { country: 'GB', region: 'GB-SCT' }).kind, 'celebration');
    assert.equal(pick('2026-01-02T08:00:00Z', { country: 'GB' }).kind, 'morning');
    assert.equal(pick('2026-01-01T08:00:00Z', { country: 'JP' }).kind, 'morning');
    assert.equal(pick('2026-01-01T08:00:00Z', { country: 'GB', publicHolidays: false }).kind, 'morning');
    assert.equal(pick('2026-01-01T08:00:00Z', { country: 'GB' }, 'UTC', {}).kind, 'morning');
});
test('fixed-date rules have a verified year window and a deterministic tie break', () => {
    const fixtures = { version: 'test', events: [
        { id:'local',date:'2026-01-01',country:'GB',regions:['GB-SCT'],category:'public' },
        { id:'new_year',monthDay:'01-01',firstYear:2026,lastYear:2027,country:'GB',regions:[],category:'national',priority:5 }
    ] };
    assert.equal(pick('2026-01-01T08:00:00Z', { country:'GB',region:'GB-SCT' }, 'UTC', fixtures).greeting, 'Happy New Year');
    assert.equal(pick('2028-01-01T08:00:00Z', { country:'GB' }, 'UTC', fixtures).kind, 'morning');
});

test('selects French national, movable and subdivision events only where applicable', () => {
    const france = { country: 'FR', locale: 'fr', firstName: 'Élodie' };
    const national = pick('2026-07-14T09:00:00Z', france, 'Europe/Paris');
    assert.equal(national.greeting, 'Bonne fête nationale');
    assert.equal(national.name, 'Élodie');
    assert.equal(pick('2026-07-14T09:00:00Z', { ...france, country: 'GB' }).kind, 'morning');
    assert.equal(pick('2027-03-29T09:00:00Z', { ...france, cultural: true }).kind, 'celebration');
    assert.equal(pick('2027-03-29T09:00:00Z', france).kind, 'morning');
    assert.equal(pick('2026-12-26T09:00:00Z', { ...france, region: 'FR-67', cultural: true }).kind, 'celebration');
    assert.equal(pick('2026-12-26T09:00:00Z', { ...france, cultural: true }).kind, 'morning');
    assert.equal(pick('2026-07-14T09:00:00Z', { ...france, country: 'GP' }).kind, 'celebration');
    assert.equal(pick('2028-07-14T09:00:00Z', france).kind, 'morning');
});

test('travel follows the new device zone unless a customer explicitly set a zone', () => {
    const moment = '2026-01-01T11:30:00Z';
    assert.equal(pick(moment, {}, 'America/Los_Angeles').kind, 'night');
    assert.equal(pick(moment, {}, 'Asia/Tokyo').kind, 'evening');
    assert.equal(pick(moment, { zone: 'Europe/London' }, 'Asia/Tokyo').kind, 'morning');
});
test('religious observances require independent consent', () => {
    const only = { version: 'fixture', events: [
        { date:'2026-12-25', id:'christmas', country:'GB', regions:[], category:'religious' }
    ] };
    assert.equal(pick('2026-12-25T08:00:00Z', {country:'GB',cultural:true}, 'UTC', only).kind, 'morning');
    assert.equal(pick('2026-12-25T08:00:00Z', {country:'GB',religious:true}, 'UTC', only).greeting, 'Merry Christmas');
});
