import assert from 'node:assert/strict';
import { test } from 'node:test';
import { passwordAllowed } from '../src/services/password-policy.js';
import { validatePersonalProfile } from '../src/services/personal-registration.js';

export const syntheticProfile = {
    account_type:'personal',first:'Élodie',middle:'Jean-Pierre',last:'O’Neill',birth_date:'1997-05-15',
    email:'synthetic@example.invalid',dial_code:'+1',mobile:'2025550182',residence:'GB',nationality:'FR',
    street:'42 Synthetic Lane',city:'Testborough',postal:'SW1A 1AA',employment:'employed',source_of_funds:'income',
    purpose:'everyday',tax_country:'GB',simulator_acknowledged:true
};

test('validates international names, adult eligibility, phone and local postcode', () => {
    const today=new Date('2026-12-12T00:00:00Z');
    const { profile } = validatePersonalProfile(syntheticProfile,today);
    assert.equal(profile.first,'Élodie');
    assert.equal(profile.middle,'Jean-Pierre');
    assert.equal(profile.last,'O’Neill');
    assert.equal(profile.mobile,'+12025550182');
    for (const [name,value] of [['birth_date','2009-12-13'],['birth_date','2001-02-29'],
        ['postal','invalid'],['mobile','999'],['first','<script>']]) {
        assert.equal(validatePersonalProfile({...syntheticProfile,[name]:value},today).field,name);
    }
});

test('rejects weak, breached-list, email-based and normalised name-based passwords', () => {
    for (const value of ['password', 'Password123!', 'ÉLODIE-Strong!9', 'ONeill#safe77',
        'synthetic@example.invalidA9!', 'Ä'.repeat(40)+'b0!']) {
        assert.equal(passwordAllowed(value,syntheticProfile),false);
    }
    assert.equal(passwordAllowed('Violet!Cedar874',syntheticProfile),true);
    assert.equal(passwordAllowed('Ng#Violet874Tree',{last:'Ng'}),true);
});

test('rejects malformed email addresses and recipient injection', () => {
    const today = new Date('2026-12-12T00:00:00Z');

    const invalidEmails = [
        'first@example.invalid,second@example.invalid',
        'first@example.invalid;second@example.invalid',
        'first..last@example.invalid',
        '.first@example.invalid',
        'first.@example.invalid',
        'first@example..invalid',
        'first@-example.invalid',
        'first@example-.invalid',
        'first@example',
        'first(comment)@example.invalid',
        'Name <first@example.invalid>',
        'first@example.invalid\r\nBcc: second@example.invalid',
        'a'.repeat(65) + '@example.invalid',
        'a@' + 'b'.repeat(250) + '.invalid'
    ];

    for (const email of invalidEmails) {
        assert.equal(
            validatePersonalProfile(
                { ...syntheticProfile, email },
                today
            ).field,
            'email',
            `Expected rejection: ${JSON.stringify(email)}`
        );
    }
});

test('accepts valid single-recipient email addresses', () => {
    const today = new Date('2026-12-12T00:00:00Z');

    const validEmails = [
        'first@example.invalid',
        'first.last@example.invalid',
        'first+registration@example.invalid',
        'first_last@example.invalid',
        'first-last@example.invalid',
        'first@sub.example.invalid',
        'FIRST@EXAMPLE.INVALID'
    ];

    for (const email of validEmails) {
        const result = validatePersonalProfile(
            { ...syntheticProfile, email },
            today
        );

        assert.equal(result.field, undefined);
        assert.equal(result.profile.email, email.toLowerCase());
    }
});
