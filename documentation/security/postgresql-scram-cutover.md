# Proposed PostgreSQL SCRAM-SHA-256 cutover

Previous verification observed local and host trust entries alongside host SCRAM in the disposable database. Inventory ordered HBA rules on the target installation and determine which rules first match each application, operations and simulator connection. Preserve a secured operator recovery path and capture a configuration backup before planning the cutover.

1. In an isolated clone, set the password-encryption policy to SCRAM-SHA-256 and provision rotated secrets through the approved secret store for narrowly scoped application, FX administration, callback, migration and operator identities. Test driver compatibility and avoid credential disclosure in SQL history and logs.
2. In the clone, replace application and simulator trust rules with narrowly scoped SCRAM rules. Audit include files and rule order so an earlier rule cannot still grant trust. Keep TLS and network restrictions appropriate to deployment. Apply configuration and validate syntax and the effective connection path.
3. Probe valid, wrong-password and no-password connections for each route, confirm expected role membership and run the read/write privilege, callback, financial and reconciliation suites. Confirm recovery access and rollback procedures.
4. Obtain owner approval and an agreed change window before modifying the actual host. Run post-change role and financial smoke checks and revoke superseded credentials.

Host settings remain as configured.
