const copy = {
    en: { morning: 'Good morning', afternoon: 'Good afternoon', evening: 'Good evening', night: 'Good night',
        birthday: 'Happy birthday', anniversary: 'Happy FinTrans anniversary', public: 'Enjoy the public holiday',
        religious: 'Wishing you a meaningful observance', cultural: 'Happy celebrations', new_year: 'Happy New Year', christmas: 'Merry Christmas', french_national_day: 'Happy French National Day' },
    fr: { morning: 'Bonjour', afternoon: 'Bon après-midi', evening: 'Bonsoir', night: 'Bonne nuit',
        birthday: 'Joyeux anniversaire', anniversary: 'Joyeux anniversaire chez FinTrans', public: 'Bon jour férié',
        religious: 'Que cette fête vous soit douce', cultural: 'Bonnes fêtes', new_year: 'Bonne année', christmas: 'Joyeux Noël', french_national_day: 'Bonne fête nationale' },
    es: { morning: 'Buenos días', afternoon: 'Buenas tardes', evening: 'Buenas tardes', night: 'Buenas noches',
        birthday: 'Feliz cumpleaños', anniversary: 'Feliz aniversario en FinTrans', public: 'Feliz día festivo',
        religious: 'Que disfrutes de esta celebración', cultural: 'Felices fiestas', new_year: 'Feliz Año Nuevo', christmas: 'Feliz Navidad', french_national_day: 'Feliz Fiesta Nacional de Francia' }
};

function localParts(now, zone) {
    const options = { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' };
    let formatter;
    try { formatter = new Intl.DateTimeFormat('en-CA', options); }
    catch { formatter = new Intl.DateTimeFormat('en-CA', { ...options, timeZone: 'UTC' }); }
    return Object.fromEntries(formatter.formatToParts(now).map(part => [part.type, part.value]));
}

function greetingPeriod(hour) {
    if (hour >= 5 && hour < 12) return 'morning';
    if (hour >= 12 && hour < 17) return 'afternoon';
    if (hour >= 17 && hour < 21) return 'evening';
    return 'night';
}

export function resolveWelcome(profile = {}, { now = new Date(), deviceZone, calendar } = {}) {
    const locale = Object.hasOwn(copy, profile.locale) ? profile.locale : 'en';
    const { year, month, day, hour } = localParts(now, profile.zone || deviceZone);
    const localDate = `${year}-${month}-${day}`;
    const dayOfYear = `${month}-${day}`;
    let kind = greetingPeriod(Number(hour));
    let message;
    if (profile.birthday === true && profile.birthdayDate === dayOfYear) kind = 'birthday';
    else if (profile.anniversary === true && typeof profile.membershipDate === 'string' &&
        profile.membershipDate < localDate && profile.membershipDate.slice(5) === dayOfYear) kind = 'anniversary';
    else if (profile.country && calendar?.version && Array.isArray(calendar.events)) {
        const matches = calendar.events.filter(event =>
            event?.country === profile.country && Array.isArray(event.regions) &&
            (event.regions.length === 0 || event.regions.includes(profile.region)) &&
            (event.date === localDate || (event.monthDay === dayOfYear &&
                Number(year) >= event.firstYear && Number(year) <= event.lastYear)) &&
            (event.category === 'religious' ? profile.religious === true : event.category === 'cultural' ? profile.cultural === true :
                ['public', 'national'].includes(event.category) && profile.publicHolidays !== false));
        matches.sort((a, b) => (b.priority || 0) - (a.priority || 0) ||
            Number(b.regions.length > 0) - Number(a.regions.length > 0) ||
            String(a.id).localeCompare(String(b.id), 'en'));
        if (matches.length) {
            kind = 'celebration';
            const { id, category } = matches[0];
            message = Object.hasOwn(copy[locale], id) ? copy[locale][id] : copy[locale][category === 'national' ? 'public' : category];
        }
    }
    const name = [profile.preferredName, profile.firstName]
        .find(value => typeof value === 'string' && value.trim())?.trim();
    const greeting = message ?? copy[locale][kind];
    return { kind, locale, greeting, name, localDate };
}
