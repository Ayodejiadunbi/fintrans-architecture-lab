import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { loadCalendarRelease, validateCalendarRelease } from '../src/services/welcome-calendar.mjs';

const [input, output, version, reviewedOn, reviewBy, ...extra] = process.argv.slice(2);
if (!input || !output || !version || !reviewedOn || !reviewBy || extra.length) {
    throw new Error('Expected input path, new output path, release version, review date and expiry date');
}

const source = JSON.parse(await readFile(input, 'utf8'));
const release = { version, reviewedOn, reviewBy, sources: source.sources, events: source.events };
if (!validateCalendarRelease(release)) throw new Error('Calendar release failed validation');

const payload = JSON.stringify(release, null, 2) + '\n';
if (Buffer.byteLength(payload) > 512 * 1024) throw new Error('Calendar release exceeds the API file limit');
await writeFile(output, payload, { flag: 'wx' });
if (!await loadCalendarRelease(output)) throw new Error('Written release could not be loaded');
console.log(JSON.stringify({
    version, reviewedOn, reviewBy, jurisdictions: new Set(release.events.map(event => event.country)).size,
    events: release.events.length, sha256: createHash('sha256').update(payload).digest('hex')
}));
