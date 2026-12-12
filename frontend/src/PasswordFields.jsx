import React, { useState } from 'react';

export function PasswordField({ name = 'password', label = 'Password', fresh = false, onChange }) {
    const [visible, setVisible] = useState(false);
    return <div className="auth-password">
        <label>{label}<input name={name} type={visible ? 'text' : 'password'}
            autoComplete={fresh ? 'new-password' : 'current-password'} onChange={onChange} required /></label>
        <button type="button" className="text-action" onClick={() => setVisible(value => !value)}
            aria-pressed={visible}>{visible ? 'Hide' : 'Show'} {label.toLowerCase()}</button>
    </div>;
}

export function PasswordRequirements({ value }) {
    const checks = [
        ['At least 12 characters and at most 72 UTF-8 bytes', [...value].length>=12 && new TextEncoder().encode(value).length<=72],
        ['Uppercase letter', /\p{Lu}/u.test(value)], ['Lowercase letter', /\p{Ll}/u.test(value)],
        ['Number', /\p{N}/u.test(value)], ['Special character', /[\p{P}\p{S}]/u.test(value)]
    ];
    return <ul className="password-checks" aria-label="Password requirements">{checks.map(([label,met]) =>
        <li key={label}>{met ? 'Met · ' : 'Pending · '}{label}</li>)}</ul>;
}
