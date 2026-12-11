import { open } from 'node:fs/promises';

const maxBytes = 512 * 1024;
const maxEvents = 4000;
const plainRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function date(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(value + 'T00:00:00Z');
    return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
}

function httpsSource(value) {
    try { return typeof value === 'string' && new URL(value).protocol === 'https:'; }
    catch { return false; }
}

export function validateCalendarRelease(release, today = new Date().toISOString().slice(0, 10)) {
    if (!plainRecord(release) || typeof release.version !== 'string' ||
        !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(release.version) ||
        !date(release.reviewedOn) || !date(release.reviewBy) || release.reviewedOn > today ||
        today >= release.reviewBy || Date.parse(release.reviewBy) - Date.parse(release.reviewedOn) > 366 * 86400000 ||
        !plainRecord(release.sources) || !Array.isArray(release.events) || release.events.length > maxEvents) return null;
    const groups = new Set();
    for (const event of release.events) {
        if (!plainRecord(event) || typeof event.id !== 'string' || !event.id.trim() || event.id.length > 100 ||
            typeof event.country !== 'string' || !/^[A-Z]{2}$/.test(event.country) ||
            !Array.isArray(event.regions) || event.regions.some(region => typeof region !== 'string' ||
                !/^[A-Z]{2}-[A-Z0-9]{1,6}$/.test(region) || !region.startsWith(event.country + '-')) ||
            !['national','public','cultural','religious'].includes(event.category) ||
            typeof event.source !== 'string' || !Object.hasOwn(release.sources, event.source) || !httpsSource(release.sources[event.source]) ||
            (event.priority !== undefined && !Number.isSafeInteger(event.priority))) return null;
        const fixed = /^\d{2}-\d{2}$/.test(event.monthDay ?? '') && date('2000-' + event.monthDay) &&
            Number.isInteger(event.firstYear) && Number.isInteger(event.lastYear) &&
            event.firstYear >= 1900 && event.lastYear <= 9998 && event.lastYear >= event.firstYear &&
            event.lastYear - event.firstYear <= 1;
        if (event.date === undefined ? !fixed : !date(event.date) || event.monthDay !== undefined) return null;
        const key = JSON.stringify([event.country, [...event.regions].sort(), event.id, event.date ?? event.monthDay]);
        if (groups.has(key)) return null;
        groups.add(key);
    }
    return release;
}

export async function loadCalendarRelease(path, today) {
    if (!path) return null;
    let handle;
    try {
        handle = await open(path, 'r');
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > maxBytes) return null;
        const buffer = Buffer.alloc(stat.size + 1);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        if (bytesRead !== stat.size) return null;
        return validateCalendarRelease(JSON.parse(buffer.toString('utf8', 0, bytesRead)), today);
    } catch {
        return null;
    } finally {
        await handle?.close();
    }
}
