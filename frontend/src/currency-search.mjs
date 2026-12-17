export function searchCurrencyCatalogue(currencies, search, selected = '') {
    const query = String(search ?? '').trim().toLowerCase();

    const matches = currencies.filter(row =>
        [row.code, row.name].some(value =>
            String(value).toLowerCase().includes(query)
        )
    );

    const visible = currencies.filter(row =>
        row.code === selected || matches.includes(row)
    );

    return { query, matches, visible };
}
