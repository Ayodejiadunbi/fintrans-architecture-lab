import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const common = new Set(readFileSync(new URL('../data/common-password-digests.txt', import.meta.url), 'utf8')
    .split(/\r?\n/).filter(Boolean));
function normalize(value) {
    return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

export function passwordAllowed(password, { first = '', last = '', email = '' } = {}) {
    if (typeof password !== 'string' || [...password].length < 12 || Buffer.byteLength(password, 'utf8') > 72 ||
        !/\p{Lu}/u.test(password) || !/\p{Ll}/u.test(password) || !/\p{N}/u.test(password) ||
        !/[\p{P}\p{S}]/u.test(password) || /[\p{Cc}]/u.test(password)) return false;

    const folded = normalize(password);
    const letters = value => normalize(value).replace(/[^\p{L}\p{N}]/gu, '');
    const compact = letters(password);
    const names = [first, last].map(letters).filter(name => [...name].length >= 3);
    if (names.some(name => compact.includes(name)) || (email && folded.includes(normalize(email)))) return false;
    const digest = value => createHash('sha256').update(value).digest('hex');
    return !common.has(digest(folded)) && !common.has(digest(folded.replace(/[\p{N}\p{P}\p{S}]+$/gu, '')));
}
