-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MIGRATION: 008
-- MODULE: International Country Reference
-- AUTHORITY: ADR-001
-- ============================================================

\set ON_ERROR_STOP on

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;

-- SECTION 1: Migration safety checks.

DO $$
DECLARE
    v_table_owner NAME;
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) THEN
        RAISE EXCEPTION
            'Country migration restricted to authorised test databases.';
    END IF;

    SELECT pg_get_userbyid(relowner)
    INTO STRICT v_table_owner
    FROM pg_class
    WHERE oid = 'public.ledger_accounts'::regclass;

    IF CURRENT_USER = 'fintrans_app'
       OR CURRENT_USER <> v_table_owner THEN
        RAISE EXCEPTION
            'Only the authorised ledger owner may execute this migration.'
        USING ERRCODE = '42501';
    END IF;
END;
$$;

LOCK TABLE public.currencies
IN SHARE ROW EXCLUSIVE MODE;

-- SECTION 2: Country reference table.

CREATE TABLE public.countries (
    code VARCHAR(2) PRIMARY KEY,
    alpha3_code VARCHAR(3) NOT NULL UNIQUE,
    numeric_code VARCHAR(3) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT valid_country_code
        CHECK (code ~ '^[A-Z]{2}$'),

    CONSTRAINT valid_country_alpha3_code
        CHECK (alpha3_code ~ '^[A-Z]{3}$'),

    CONSTRAINT valid_country_numeric_code
        CHECK (numeric_code ~ '^[0-9]{3}$'),

    CONSTRAINT valid_country_name
        CHECK (length(btrim(name)) > 0)
);

COMMENT ON TABLE public.countries IS
    'Geographical reference data, not regulatory authorisation.';

COMMENT ON COLUMN public.countries.is_active IS
    'Reference availability only; not service eligibility.';

-- SECTION 3: Country-currency relationships.

CREATE TABLE public.country_currencies (
    country_code VARCHAR(2) NOT NULL,
    currency_code CHAR(3) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT country_currencies_pkey
        PRIMARY KEY (country_code, currency_code),

    CONSTRAINT fk_country_currencies_country
        FOREIGN KEY (country_code)
        REFERENCES public.countries(code)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT,

    CONSTRAINT fk_country_currencies_currency
        FOREIGN KEY (currency_code)
        REFERENCES public.currencies(code)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT
);

CREATE INDEX idx_country_currencies_currency
ON public.country_currencies(currency_code);

COMMENT ON TABLE public.country_currencies IS
    'Reference associations only; not permitted payment corridors.';

-- SECTION 4: Reference dataset insertion.

-- Country source: pycountry 24.6.1
-- Currency source: SIX ISO 4217 List One
-- Publication date: 2026-09-17
-- SHA-256 of previously verified source:
-- 33139b438657d1cee116ba737807ea71d19d6de4b90f799a09c56f0cc6a1b0ff
-- EU aggregate excluded; Holy See mapped to VA.

INSERT INTO public.countries
    (code, alpha3_code, numeric_code, name)
VALUES
    ('AD', 'AND', '020', 'Andorra'),
    ('AE', 'ARE', '784', 'United Arab Emirates'),
    ('AF', 'AFG', '004', 'Afghanistan'),
    ('AG', 'ATG', '028', 'Antigua and Barbuda'),
    ('AI', 'AIA', '660', 'Anguilla'),
    ('AL', 'ALB', '008', 'Albania'),
    ('AM', 'ARM', '051', 'Armenia'),
    ('AO', 'AGO', '024', 'Angola'),
    ('AQ', 'ATA', '010', 'Antarctica'),
    ('AR', 'ARG', '032', 'Argentina'),
    ('AS', 'ASM', '016', 'American Samoa'),
    ('AT', 'AUT', '040', 'Austria'),
    ('AU', 'AUS', '036', 'Australia'),
    ('AW', 'ABW', '533', 'Aruba'),
    ('AX', 'ALA', '248', 'Åland Islands'),
    ('AZ', 'AZE', '031', 'Azerbaijan'),
    ('BA', 'BIH', '070', 'Bosnia and Herzegovina'),
    ('BB', 'BRB', '052', 'Barbados'),
    ('BD', 'BGD', '050', 'Bangladesh'),
    ('BE', 'BEL', '056', 'Belgium'),
    ('BF', 'BFA', '854', 'Burkina Faso'),
    ('BG', 'BGR', '100', 'Bulgaria'),
    ('BH', 'BHR', '048', 'Bahrain'),
    ('BI', 'BDI', '108', 'Burundi'),
    ('BJ', 'BEN', '204', 'Benin'),
    ('BL', 'BLM', '652', 'Saint Barthélemy'),
    ('BM', 'BMU', '060', 'Bermuda'),
    ('BN', 'BRN', '096', 'Brunei Darussalam'),
    ('BO', 'BOL', '068', 'Bolivia, Plurinational State of'),
    ('BQ', 'BES', '535', 'Bonaire, Sint Eustatius and Saba'),
    ('BR', 'BRA', '076', 'Brazil'),
    ('BS', 'BHS', '044', 'Bahamas'),
    ('BT', 'BTN', '064', 'Bhutan'),
    ('BV', 'BVT', '074', 'Bouvet Island'),
    ('BW', 'BWA', '072', 'Botswana'),
    ('BY', 'BLR', '112', 'Belarus'),
    ('BZ', 'BLZ', '084', 'Belize'),
    ('CA', 'CAN', '124', 'Canada'),
    ('CC', 'CCK', '166', 'Cocos (Keeling) Islands'),
    ('CD', 'COD', '180', 'Congo, The Democratic Republic of the'),
    ('CF', 'CAF', '140', 'Central African Republic'),
    ('CG', 'COG', '178', 'Congo'),
    ('CH', 'CHE', '756', 'Switzerland'),
    ('CI', 'CIV', '384', 'Côte d''Ivoire'),
    ('CK', 'COK', '184', 'Cook Islands'),
    ('CL', 'CHL', '152', 'Chile'),
    ('CM', 'CMR', '120', 'Cameroon'),
    ('CN', 'CHN', '156', 'China'),
    ('CO', 'COL', '170', 'Colombia'),
    ('CR', 'CRI', '188', 'Costa Rica'),
    ('CU', 'CUB', '192', 'Cuba'),
    ('CV', 'CPV', '132', 'Cabo Verde'),
    ('CW', 'CUW', '531', 'Curaçao'),
    ('CX', 'CXR', '162', 'Christmas Island'),
    ('CY', 'CYP', '196', 'Cyprus'),
    ('CZ', 'CZE', '203', 'Czechia'),
    ('DE', 'DEU', '276', 'Germany'),
    ('DJ', 'DJI', '262', 'Djibouti'),
    ('DK', 'DNK', '208', 'Denmark'),
    ('DM', 'DMA', '212', 'Dominica'),
    ('DO', 'DOM', '214', 'Dominican Republic'),
    ('DZ', 'DZA', '012', 'Algeria'),
    ('EC', 'ECU', '218', 'Ecuador'),
    ('EE', 'EST', '233', 'Estonia'),
    ('EG', 'EGY', '818', 'Egypt'),
    ('EH', 'ESH', '732', 'Western Sahara'),
    ('ER', 'ERI', '232', 'Eritrea'),
    ('ES', 'ESP', '724', 'Spain'),
    ('ET', 'ETH', '231', 'Ethiopia'),
    ('FI', 'FIN', '246', 'Finland'),
    ('FJ', 'FJI', '242', 'Fiji'),
    ('FK', 'FLK', '238', 'Falkland Islands (Malvinas)'),
    ('FM', 'FSM', '583', 'Micronesia, Federated States of'),
    ('FO', 'FRO', '234', 'Faroe Islands'),
    ('FR', 'FRA', '250', 'France'),
    ('GA', 'GAB', '266', 'Gabon'),
    ('GB', 'GBR', '826', 'United Kingdom'),
    ('GD', 'GRD', '308', 'Grenada'),
    ('GE', 'GEO', '268', 'Georgia'),
    ('GF', 'GUF', '254', 'French Guiana'),
    ('GG', 'GGY', '831', 'Guernsey'),
    ('GH', 'GHA', '288', 'Ghana'),
    ('GI', 'GIB', '292', 'Gibraltar'),
    ('GL', 'GRL', '304', 'Greenland'),
    ('GM', 'GMB', '270', 'Gambia'),
    ('GN', 'GIN', '324', 'Guinea'),
    ('GP', 'GLP', '312', 'Guadeloupe'),
    ('GQ', 'GNQ', '226', 'Equatorial Guinea'),
    ('GR', 'GRC', '300', 'Greece'),
    ('GS', 'SGS', '239', 'South Georgia and the South Sandwich Islands'),
    ('GT', 'GTM', '320', 'Guatemala'),
    ('GU', 'GUM', '316', 'Guam'),
    ('GW', 'GNB', '624', 'Guinea-Bissau'),
    ('GY', 'GUY', '328', 'Guyana'),
    ('HK', 'HKG', '344', 'Hong Kong'),
    ('HM', 'HMD', '334', 'Heard Island and McDonald Islands'),
    ('HN', 'HND', '340', 'Honduras'),
    ('HR', 'HRV', '191', 'Croatia'),
    ('HT', 'HTI', '332', 'Haiti'),
    ('HU', 'HUN', '348', 'Hungary'),
    ('ID', 'IDN', '360', 'Indonesia'),
    ('IE', 'IRL', '372', 'Ireland'),
    ('IL', 'ISR', '376', 'Israel'),
    ('IM', 'IMN', '833', 'Isle of Man'),
    ('IN', 'IND', '356', 'India'),
    ('IO', 'IOT', '086', 'British Indian Ocean Territory'),
    ('IQ', 'IRQ', '368', 'Iraq'),
    ('IR', 'IRN', '364', 'Iran, Islamic Republic of'),
    ('IS', 'ISL', '352', 'Iceland'),
    ('IT', 'ITA', '380', 'Italy'),
    ('JE', 'JEY', '832', 'Jersey'),
    ('JM', 'JAM', '388', 'Jamaica'),
    ('JO', 'JOR', '400', 'Jordan'),
    ('JP', 'JPN', '392', 'Japan'),
    ('KE', 'KEN', '404', 'Kenya'),
    ('KG', 'KGZ', '417', 'Kyrgyzstan'),
    ('KH', 'KHM', '116', 'Cambodia'),
    ('KI', 'KIR', '296', 'Kiribati'),
    ('KM', 'COM', '174', 'Comoros'),
    ('KN', 'KNA', '659', 'Saint Kitts and Nevis'),
    ('KP', 'PRK', '408', 'Korea, Democratic People''s Republic of'),
    ('KR', 'KOR', '410', 'Korea, Republic of'),
    ('KW', 'KWT', '414', 'Kuwait'),
    ('KY', 'CYM', '136', 'Cayman Islands'),
    ('KZ', 'KAZ', '398', 'Kazakhstan'),
    ('LA', 'LAO', '418', 'Lao People''s Democratic Republic'),
    ('LB', 'LBN', '422', 'Lebanon'),
    ('LC', 'LCA', '662', 'Saint Lucia'),
    ('LI', 'LIE', '438', 'Liechtenstein'),
    ('LK', 'LKA', '144', 'Sri Lanka'),
    ('LR', 'LBR', '430', 'Liberia'),
    ('LS', 'LSO', '426', 'Lesotho'),
    ('LT', 'LTU', '440', 'Lithuania'),
    ('LU', 'LUX', '442', 'Luxembourg'),
    ('LV', 'LVA', '428', 'Latvia'),
    ('LY', 'LBY', '434', 'Libya'),
    ('MA', 'MAR', '504', 'Morocco'),
    ('MC', 'MCO', '492', 'Monaco'),
    ('MD', 'MDA', '498', 'Moldova, Republic of'),
    ('ME', 'MNE', '499', 'Montenegro'),
    ('MF', 'MAF', '663', 'Saint Martin (French part)'),
    ('MG', 'MDG', '450', 'Madagascar'),
    ('MH', 'MHL', '584', 'Marshall Islands'),
    ('MK', 'MKD', '807', 'North Macedonia'),
    ('ML', 'MLI', '466', 'Mali'),
    ('MM', 'MMR', '104', 'Myanmar'),
    ('MN', 'MNG', '496', 'Mongolia'),
    ('MO', 'MAC', '446', 'Macao'),
    ('MP', 'MNP', '580', 'Northern Mariana Islands'),
    ('MQ', 'MTQ', '474', 'Martinique'),
    ('MR', 'MRT', '478', 'Mauritania'),
    ('MS', 'MSR', '500', 'Montserrat'),
    ('MT', 'MLT', '470', 'Malta'),
    ('MU', 'MUS', '480', 'Mauritius'),
    ('MV', 'MDV', '462', 'Maldives'),
    ('MW', 'MWI', '454', 'Malawi'),
    ('MX', 'MEX', '484', 'Mexico'),
    ('MY', 'MYS', '458', 'Malaysia'),
    ('MZ', 'MOZ', '508', 'Mozambique'),
    ('NA', 'NAM', '516', 'Namibia'),
    ('NC', 'NCL', '540', 'New Caledonia'),
    ('NE', 'NER', '562', 'Niger'),
    ('NF', 'NFK', '574', 'Norfolk Island'),
    ('NG', 'NGA', '566', 'Nigeria'),
    ('NI', 'NIC', '558', 'Nicaragua'),
    ('NL', 'NLD', '528', 'Netherlands'),
    ('NO', 'NOR', '578', 'Norway'),
    ('NP', 'NPL', '524', 'Nepal'),
    ('NR', 'NRU', '520', 'Nauru'),
    ('NU', 'NIU', '570', 'Niue'),
    ('NZ', 'NZL', '554', 'New Zealand'),
    ('OM', 'OMN', '512', 'Oman'),
    ('PA', 'PAN', '591', 'Panama'),
    ('PE', 'PER', '604', 'Peru'),
    ('PF', 'PYF', '258', 'French Polynesia'),
    ('PG', 'PNG', '598', 'Papua New Guinea'),
    ('PH', 'PHL', '608', 'Philippines'),
    ('PK', 'PAK', '586', 'Pakistan'),
    ('PL', 'POL', '616', 'Poland'),
    ('PM', 'SPM', '666', 'Saint Pierre and Miquelon'),
    ('PN', 'PCN', '612', 'Pitcairn'),
    ('PR', 'PRI', '630', 'Puerto Rico'),
    ('PS', 'PSE', '275', 'Palestine, State of'),
    ('PT', 'PRT', '620', 'Portugal'),
    ('PW', 'PLW', '585', 'Palau'),
    ('PY', 'PRY', '600', 'Paraguay'),
    ('QA', 'QAT', '634', 'Qatar'),
    ('RE', 'REU', '638', 'Réunion'),
    ('RO', 'ROU', '642', 'Romania'),
    ('RS', 'SRB', '688', 'Serbia'),
    ('RU', 'RUS', '643', 'Russian Federation'),
    ('RW', 'RWA', '646', 'Rwanda'),
    ('SA', 'SAU', '682', 'Saudi Arabia'),
    ('SB', 'SLB', '090', 'Solomon Islands'),
    ('SC', 'SYC', '690', 'Seychelles'),
    ('SD', 'SDN', '729', 'Sudan'),
    ('SE', 'SWE', '752', 'Sweden'),
    ('SG', 'SGP', '702', 'Singapore'),
    ('SH', 'SHN', '654', 'Saint Helena, Ascension and Tristan da Cunha'),
    ('SI', 'SVN', '705', 'Slovenia'),
    ('SJ', 'SJM', '744', 'Svalbard and Jan Mayen'),
    ('SK', 'SVK', '703', 'Slovakia'),
    ('SL', 'SLE', '694', 'Sierra Leone'),
    ('SM', 'SMR', '674', 'San Marino'),
    ('SN', 'SEN', '686', 'Senegal'),
    ('SO', 'SOM', '706', 'Somalia'),
    ('SR', 'SUR', '740', 'Suriname'),
    ('SS', 'SSD', '728', 'South Sudan'),
    ('ST', 'STP', '678', 'Sao Tome and Principe'),
    ('SV', 'SLV', '222', 'El Salvador'),
    ('SX', 'SXM', '534', 'Sint Maarten (Dutch part)'),
    ('SY', 'SYR', '760', 'Syrian Arab Republic'),
    ('SZ', 'SWZ', '748', 'Eswatini'),
    ('TC', 'TCA', '796', 'Turks and Caicos Islands'),
    ('TD', 'TCD', '148', 'Chad'),
    ('TF', 'ATF', '260', 'French Southern Territories'),
    ('TG', 'TGO', '768', 'Togo'),
    ('TH', 'THA', '764', 'Thailand'),
    ('TJ', 'TJK', '762', 'Tajikistan'),
    ('TK', 'TKL', '772', 'Tokelau'),
    ('TL', 'TLS', '626', 'Timor-Leste'),
    ('TM', 'TKM', '795', 'Turkmenistan'),
    ('TN', 'TUN', '788', 'Tunisia'),
    ('TO', 'TON', '776', 'Tonga'),
    ('TR', 'TUR', '792', 'Türkiye'),
    ('TT', 'TTO', '780', 'Trinidad and Tobago'),
    ('TV', 'TUV', '798', 'Tuvalu'),
    ('TW', 'TWN', '158', 'Taiwan, Province of China'),
    ('TZ', 'TZA', '834', 'Tanzania, United Republic of'),
    ('UA', 'UKR', '804', 'Ukraine'),
    ('UG', 'UGA', '800', 'Uganda'),
    ('UM', 'UMI', '581', 'United States Minor Outlying Islands'),
    ('US', 'USA', '840', 'United States'),
    ('UY', 'URY', '858', 'Uruguay'),
    ('UZ', 'UZB', '860', 'Uzbekistan'),
    ('VA', 'VAT', '336', 'Holy See (Vatican City State)'),
    ('VC', 'VCT', '670', 'Saint Vincent and the Grenadines'),
    ('VE', 'VEN', '862', 'Venezuela, Bolivarian Republic of'),
    ('VG', 'VGB', '092', 'Virgin Islands, British'),
    ('VI', 'VIR', '850', 'Virgin Islands, U.S.'),
    ('VN', 'VNM', '704', 'Viet Nam'),
    ('VU', 'VUT', '548', 'Vanuatu'),
    ('WF', 'WLF', '876', 'Wallis and Futuna'),
    ('WS', 'WSM', '882', 'Samoa'),
    ('YE', 'YEM', '887', 'Yemen'),
    ('YT', 'MYT', '175', 'Mayotte'),
    ('ZA', 'ZAF', '710', 'South Africa'),
    ('ZM', 'ZMB', '894', 'Zambia'),
    ('ZW', 'ZWE', '716', 'Zimbabwe');

INSERT INTO public.country_currencies
    (country_code, currency_code)
VALUES
    ('AD', 'EUR'),
    ('AO', 'AOA'),
    ('AS', 'USD'),
    ('AT', 'EUR'),
    ('AU', 'AUD'),
    ('AX', 'EUR'),
    ('BE', 'EUR'),
    ('BF', 'XOF'),
    ('BG', 'EUR'),
    ('BJ', 'XOF'),
    ('BL', 'EUR'),
    ('BQ', 'USD'),
    ('BW', 'BWP'),
    ('CA', 'CAD'),
    ('CC', 'AUD'),
    ('CF', 'XAF'),
    ('CG', 'XAF'),
    ('CH', 'CHF'),
    ('CI', 'XOF'),
    ('CM', 'XAF'),
    ('CX', 'AUD'),
    ('CY', 'EUR'),
    ('DE', 'EUR'),
    ('EC', 'USD'),
    ('EE', 'EUR'),
    ('EG', 'EGP'),
    ('EH', 'MAD'),
    ('ES', 'EUR'),
    ('ET', 'ETB'),
    ('FI', 'EUR'),
    ('FM', 'USD'),
    ('FR', 'EUR'),
    ('GA', 'XAF'),
    ('GB', 'GBP'),
    ('GF', 'EUR'),
    ('GG', 'GBP'),
    ('GH', 'GHS'),
    ('GM', 'GMD'),
    ('GP', 'EUR'),
    ('GQ', 'XAF'),
    ('GR', 'EUR'),
    ('GU', 'USD'),
    ('GW', 'XOF'),
    ('HM', 'AUD'),
    ('HR', 'EUR'),
    ('HT', 'USD'),
    ('IE', 'EUR'),
    ('IM', 'GBP'),
    ('IO', 'USD'),
    ('IT', 'EUR'),
    ('JE', 'GBP'),
    ('JP', 'JPY'),
    ('KE', 'KES'),
    ('KI', 'AUD'),
    ('LI', 'CHF'),
    ('LS', 'ZAR'),
    ('LT', 'EUR'),
    ('LU', 'EUR'),
    ('LV', 'EUR'),
    ('MA', 'MAD'),
    ('MC', 'EUR'),
    ('ME', 'EUR'),
    ('MF', 'EUR'),
    ('MH', 'USD'),
    ('ML', 'XOF'),
    ('MP', 'USD'),
    ('MQ', 'EUR'),
    ('MT', 'EUR'),
    ('NA', 'ZAR'),
    ('NE', 'XOF'),
    ('NF', 'AUD'),
    ('NG', 'NGN'),
    ('NL', 'EUR'),
    ('NR', 'AUD'),
    ('PA', 'USD'),
    ('PM', 'EUR'),
    ('PR', 'USD'),
    ('PT', 'EUR'),
    ('PW', 'USD'),
    ('RE', 'EUR'),
    ('RW', 'RWF'),
    ('SI', 'EUR'),
    ('SK', 'EUR'),
    ('SL', 'SLE'),
    ('SM', 'EUR'),
    ('SN', 'XOF'),
    ('SV', 'USD'),
    ('TC', 'USD'),
    ('TD', 'XAF'),
    ('TF', 'EUR'),
    ('TG', 'XOF'),
    ('TL', 'USD'),
    ('TV', 'AUD'),
    ('TZ', 'TZS'),
    ('UG', 'UGX'),
    ('UM', 'USD'),
    ('US', 'USD'),
    ('VA', 'EUR'),
    ('VG', 'USD'),
    ('VI', 'USD'),
    ('YT', 'EUR'),
    ('ZA', 'ZAR'),
    ('ZM', 'ZMW');


-- SECTION 5: Restrict reference data permissions.

REVOKE ALL ON TABLE
    public.countries,
    public.country_currencies
FROM PUBLIC;

REVOKE ALL ON TABLE
    public.countries,
    public.country_currencies
FROM fintrans_app;

GRANT SELECT ON TABLE
    public.countries,
    public.country_currencies
TO fintrans_app;

-- SECTION 6: Final migration integrity checks.

DO $$
DECLARE
    v_table TEXT;
    v_privilege TEXT;
BEGIN
    IF (SELECT COUNT(*) FROM public.countries) <> 249 THEN
        RAISE EXCEPTION 'Country reference count mismatch.';
    END IF;

    IF (
        SELECT COUNT(*)
        FROM public.country_currencies
    ) <> 103 THEN
        RAISE EXCEPTION 'Country-currency count mismatch.';
    END IF;

    IF (
        SELECT COUNT(DISTINCT currency_code)
        FROM public.country_currencies
    ) <> 24 THEN
        RAISE EXCEPTION 'Currency coverage mismatch.';
    END IF;

    IF (SELECT COUNT(*) FROM public.currencies) <> 24
       OR EXISTS (
           SELECT 1
           FROM public.currencies
           WHERE NOT is_active
              OR decimal_places <> CASE
                  WHEN code IN (
                      'JPY', 'RWF', 'UGX', 'XAF', 'XOF'
                  ) THEN 0
                  ELSE 2
              END
       )
    THEN
        RAISE EXCEPTION 'Unexpected currency baseline.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.countries
        WHERE NOT is_active OR code = 'EU'
    ) THEN
        RAISE EXCEPTION 'Invalid country reference state.';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.country_currencies
        WHERE country_code = 'VA'
          AND currency_code = 'EUR'
    ) OR NOT EXISTS (
        SELECT 1 FROM public.country_currencies
        WHERE country_code = 'BG'
          AND currency_code = 'EUR'
    ) THEN
        RAISE EXCEPTION 'Required currency mapping missing.';
    END IF;

    FOREACH v_table IN ARRAY ARRAY[
        'public.countries',
        'public.country_currencies'
    ]
    LOOP
        IF NOT has_table_privilege(
            'fintrans_app', v_table, 'SELECT'
        ) THEN
            RAISE EXCEPTION
                'Missing SELECT permission: %', v_table;
        END IF;

        IF has_any_column_privilege(
            'fintrans_app', v_table, 'INSERT'
        ) OR has_any_column_privilege(
            'fintrans_app', v_table, 'UPDATE'
        ) OR has_any_column_privilege(
            'fintrans_app', v_table, 'REFERENCES'
        ) THEN
            RAISE EXCEPTION
                'Unexpected column privilege on %', v_table;
        END IF;

        FOREACH v_privilege IN ARRAY ARRAY[
            'INSERT', 'UPDATE', 'DELETE',
            'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'
        ]
        LOOP
            IF has_table_privilege(
                'fintrans_app', v_table, v_privilege
            ) THEN
                RAISE EXCEPTION
                    'Unexpected privilege: % on %',
                    v_privilege, v_table;
            END IF;
        END LOOP;
    END LOOP;

    RAISE NOTICE 'PASS: Country reference integrity.';
    RAISE NOTICE 'PASS: 249 countries.';
    RAISE NOTICE 'PASS: 103 currency relationships.';
    RAISE NOTICE 'PASS: 24 active currencies preserved.';
    RAISE NOTICE 'PASS: Application read-only permissions.';
END;
$$;

COMMIT;
