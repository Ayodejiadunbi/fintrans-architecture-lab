
import React, { useState } from 'react';

const flag = code =>
    Array.from(code, letter =>
        String.fromCodePoint(127397 + letter.charCodeAt(0))
    ).join('');

export function RegistrationPhone({
    countries,
    initialCountry,
    countryName,
    number,
    title,
    contactType
}) {
    const [selected, setSelected] = useState(
        initialCountry ?? ''
    );

    const [search, setSearch] = useState('');
    const options = countries.filter(row => row.dial_code);
    const query = search.trim().toLowerCase();

    const matches = options.filter(row =>
        [row.name, row.code, row.dial_code].some(value =>
            String(value).toLowerCase().includes(query)
        )
    );

    const visibleOptions = options.filter(row =>
        row.code === selected || matches.includes(row)
    );

    return (
        <fieldset className="registration-phone">
            <legend>{title}</legend>

            {contactType}

            <label>
                Find telephone country
                <input
                    type="search"
                    value={search}
                    placeholder="Search country or dialling code"
                    autoComplete="off"
                    onChange={event => setSearch(event.target.value)}
                    onKeyDown={event => {
                        if (event.key === 'Enter') event.preventDefault();
                    }}
                />
            </label>

            {query && !matches.length && (
                <small role="status">No matching countries.</small>
            )}

            <div className="registration-phone-row">
                <label>
                    Country code
                    <select
                        name={countryName}
                        value={selected}
                        required
                        onChange={event =>
                            setSelected(event.target.value)
                        }
                    >
                        <option value="">Select country</option>

                        {visibleOptions.map(row => (
                            <option
                                key={row.code}
                                value={row.code}
                            >
                                {flag(row.code)} {row.dial_code}
                                {selected !== row.code
                                    ? ` — ${row.name}`
                                    : ''}
                            </option>
                        ))}
                    </select>
                </label>

                {number}
            </div>

            {!options.length && (
                <p role="status">
                    Telephone country reference unavailable.
                </p>
            )}
        </fieldset>
    );
}
