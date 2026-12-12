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

test('rejects the reported UK drama number, normalises real formats and respects shared calling codes', async () => {
    const { normalizeRegistrationPhone } = await import('../src/services/personal-registration.js');
    const payload = { ...syntheticProfile, dial_code:'+44', phone_country:'GB', mobile:'7700900123' };
    assert.equal(validatePersonalProfile(payload,new Date('2026-12-12'),1).field,'mobile');
    for (const number of ['07400 123456','+44 7400 123456','0044 7400 123456','7400 123456']) {
        assert.equal(normalizeRegistrationPhone(number,'GB','+44',true),'+447400123456');
    }
    assert.equal(normalizeRegistrationPhone('+1 202 555 0182','CA','+1',true),null);
    assert.equal(normalizeRegistrationPhone('+44 20 7946 0123','GB','+44',true),null);
    assert.equal(normalizeRegistrationPhone('+44 20 7946 0123','GB','+44'),'+442079460123');
});

test('validates an optional unverified additional contact and exact adult boundary', () => {
    const now = new Date('2026-12-12T00:00:00Z');
    const profile = { ...syntheticProfile, birth_date:'2008-12-12', additional_country:'GB',
        additional_type:'work', additional_phone:'020 7946 0123' };
    assert.equal(validatePersonalProfile(profile,now).profile.additional_phone,'+442079460123');
    assert.equal(validatePersonalProfile({...profile,birth_date:'2008-12-13'},now,0).field,'birth_date');
    assert.equal(validatePersonalProfile({...profile,birth_date:'2010-03-01'},new Date('2028-02-29'),0).field,'birth_date');
    assert.equal(validatePersonalProfile({...profile,birth_date:'2008-02-29'},new Date('2026-03-01'),0).field,undefined);
    assert.equal(validatePersonalProfile({...profile,additional_type:'mobile'},now,1).field,'additional_phone');
    assert.equal(validatePersonalProfile({...profile,additional_country:'US',additional_phone:syntheticProfile.mobile},now,1).field,'additional_phone');
});

test('UK address simulator is deterministic and unsupported countries permit manual entry', async () => {
    const { lookupRegistrationAddress } = await import('../src/services/registration-address.js');
    const result = lookupRegistrationAddress('GB','sw1a1aa');
    assert.equal(result.simulated,true);
    assert.equal(result.addresses.length,2);
    assert.deepEqual(result,lookupRegistrationAddress('GB','SW1A 1AA'));
    assert.deepEqual(lookupRegistrationAddress('GB','AB1 2CD').addresses,[]);
    assert.deepEqual(lookupRegistrationAddress('US','20001'),{ simulated:true, supported:false, addresses:[] });
});

test('bcrypt actually hashes and compares a synthetic password', async () => {
    const { default:bcrypt } = await import('bcrypt');
    const password = 'Violet!Cedar874';
    const hash = await bcrypt.hash(password,12);
    assert.notEqual(hash,password);
    assert.equal(await bcrypt.compare(password,hash),true);
    assert.equal(await bcrypt.compare(password+'x',hash),false);
});
