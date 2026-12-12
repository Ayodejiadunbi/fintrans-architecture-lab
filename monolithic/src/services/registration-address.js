const simulatedAddresses = {
    'SW1A 1AA': [
        { street: '12 Demo Crescent', unit: 'Flat 2', city: 'London', region: 'Greater London', postal: 'SW1A 1AA' },
        { street: '44 Sample Mews', unit: '', city: 'London', region: 'Greater London', postal: 'SW1A 1AA' }
    ]
};

const providers = {
    GB: postcode => simulatedAddresses[postcode.replace(/\s+/g, '').toUpperCase().replace(/(.{3})$/, ' $1')] ?? []
};

export function lookupRegistrationAddress(country, postcode) {
    return { simulated: true, supported: Object.hasOwn(providers, country),
        addresses: Object.hasOwn(providers, country) ? providers[country](postcode) : [] };
}
