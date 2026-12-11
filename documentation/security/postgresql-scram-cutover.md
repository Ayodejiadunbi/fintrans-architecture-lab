# Proposed PostgreSQL SCRAM-SHA-256 cutover

Previous verification observed local and host trust entries alongside host SCRAM in the disposable database. Inventory ordered HBA rules on the target installation and determine which rules first match each application, operations and simulator connection. Preserve a secured operator recovery path and capture a configuration backup before planning the cutover.

1. In an isolated clone, set the password-encryption policy to SCRAM-SHA-256 and provision rotated secrets through the approved secret store for narrowly scoped application, FX administration, callback, migration and operator identities. Test driver compatibility and avoid credential disclosure in SQL history and logs.
2. In the clone, replace application and simulator trust rules with narrowly scoped SCRAM rules. Audit include files and rule order so an earlier rule cannot still grant trust. Keep TLS and network restrictions appropriate to deployment. Apply configuration and validate syntax and the effective connection path.
3. Probe valid, wrong-password and no-password connections for each route, confirm expected role membership and run the read/write privilege, callback, financial and reconciliation suites. Confirm recovery access and rollback procedures.
4. Obtain owner approval and an agreed change window before modifying the actual host. Run post-change role and financial smoke checks and revoke superseded credentials.

## Isolated rehearsal

On 11 December 2026 a disposable PostgreSQL 17 container received a copy of the integration database with new test-only passwords and local and TCP SCRAM-SHA-256 rules. All seven effective HBA entries used SCRAM-SHA-256. The database owner, application, FX administration login, provider confirmation login and dedicated recovery operator each authenticated with the assigned test password and failed with missing and incorrect passwords. The application role lacked direct balance updates, recovery-grant table reads, approval and callback execution. The dedicated recovery login could approve cases and lacked direct password-hash access. Group roles remained `NOLOGIN` and the FX and provider login identities inherited their respective groups. The container was stopped and removed after the rehearsal.

The owner’s PostgreSQL configuration was untouched. Shared deployment still requires an approved host-specific change window, TLS, role-specific application smoke tests, and rollback rehearsal. Evidence is in `/workspace/.fintrans-evidence/security-completion/scram-operator.log`.

## TLS deployment candidate

The application, FX administration and simulator connection pools share `monolithic/src/config/database-tls.js`. Set `DB_REQUIRE_TLS=true` and mount the CA file read-only at `DB_TLS_CA_FILE`. Configure `DB_HOST` with the certificate's verified DNS name. Use a different protected credential per database login. Operator tooling using a connection URL must explicitly configure verified TLS and its trust root.

On an isolated deployment, configure `ssl=on`, `ssl_min_protocol_version='TLSv1.2'`, server certificate and private-key paths, and `password_encryption='scram-sha-256'`. Mount the private key with PostgreSQL-readable owner-only permissions. Order the HBA rules so that an application subnet cannot match an earlier broad rule.

```conf
# Replace placeholders using the owner-approved private subnet and DB name.
hostssl <database> fintrans_app <application-subnet> scram-sha-256
hostssl <database> <fx-login> <fx-subnet> scram-sha-256
hostssl <database> <callback-login> <callback-subnet> scram-sha-256
hostssl <database> <recovery-login> <operator-subnet> scram-sha-256
hostnossl all all <application-subnet> reject
```

Probe the actual API, FX and callback credentials over TLS. A successful probe must show TLS in `pg_stat_ssl`. Repeat with wrong/no password, plaintext, an incorrect trust root and a hostname mismatch. Verify approval and monetary least privilege, then rehearse rollback to the documented secured configuration. Keep an authenticated private operator route throughout the change. Obtain explicit owner approval before applying the host configuration.

The separate disposable TLS test negotiated TLS 1.3 with the application pool, blocked plaintext, rejected an untrusted CA and failed closed on a missing configured CA. The prior SCRAM clone exercised five roles. Deployment DNS, per-role paths, network ACLs and the owner's host remain outside this rehearsal.
