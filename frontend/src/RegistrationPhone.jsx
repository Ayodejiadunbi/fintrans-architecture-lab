import React, { useState } from 'react';

const flag = code => Array.from(code, letter => String.fromCodePoint(127397 + letter.charCodeAt(0))).join('');

export function RegistrationPhone({ countries, initialCountry, countryName, number, title }) {
    const [filter,setFilter] = useState('');
    const [selected,setSelected] = useState(initialCountry ?? '');
    const query = filter.trim().toLowerCase();
    const options = countries.filter(row => row.dial_code &&
        (selected===row.code || `${row.name} ${row.dial_code} ${row.code}`.toLowerCase().includes(query)));

    return <fieldset className="registration-phone">
        <legend>{title}</legend>
        <label>Search countries or dialling codes<input type="search" value={filter}
            onChange={event => setFilter(event.target.value)} /></label>
        <div className="registration-phone-row">
            <label>Telephone country and dialling code<select name={countryName} value={selected} required
                onChange={event => setSelected(event.target.value)}>
                <option value="">Select country</option>
                {options.map(row => <option key={row.code} value={row.code}>
                    {flag(row.code)} {row.name} {row.dial_code}
                </option>)}
            </select></label>
            {number}
        </div>
        {!options.length && <p role="status">No telephone countries match this search.</p>}
    </fieldset>;
}
