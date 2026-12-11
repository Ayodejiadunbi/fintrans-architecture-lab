# FinTrans live review

11 December 2026. The live review used the running Vite app and the disposable monolith, with synthetic GBP, USD and EUR accounts. Sign-in was captured before filling fields. MFA was captured before generating an authenticator secret. No private credentials were exported. The screenshots and logs live under `/workspace/fintrans-review/`.

The implementation keeps the desktop sidebar, dashboard tile order, worldwide banner and purple/lilac/white treatment. The mobile view keeps the approved Payments label and Home/More Security Centre and Help Centre entry points. Compared with the original, responsive spacing and typography are approximate. Banking uses the implemented account and activity panels, with no dedicated Savings tab. The Spending panel displays sourced rows and only charts one currency at a time. The overview replaces fictional balances and historical growth with verified data or an unavailable state. Unverified store and trademark claims are omitted. No alternate visual design was introduced.

Desktop and mobile keyboard skip-link, horizontal overflow and automated WCAG A/AA home rules passed. This is a targeted accessibility check. Live browser checks covered enrolment, sign-in, creating and reading three currency accounts and session revocation. Browser retry tests use intercepted responses to prove separate review, PIN submission and the same idempotency key after a simulated 503. The five focused backend suites passed on the monolith.

The running app was opened in cloud Chromium. The environment currently has no configured hosted HTTP preview port. The desktop environment can open the local dashboard, and the owner can add HTTP Preview port 4173 if a private hosted link is needed. Any hosted setup must verify the listener, allowed origin and access policy.

## Workflow status

- Banking deposit, withdrawal and transfer use explicit review and PIN confirmation. History provides a scoped receipt view and PDF download. Notifications support marking items read.
- FX offers a quote, server amounts and expiry review, then confirmation. Connect offers simulated beneficiary creation/revocation, remittance quotation/submission, funding status and internal execution. External funding requires signed provider completion.
- Pay supports checkout lookup and confirmation. Merchant lifecycle and protected payment operator screens remain open. Cards support simulated creation and status controls. Physical card operations are outside the implemented UI.
- The current portfolio and reporting preference endpoints are live in the monolith. Protected entitlement attribution and historical percentage changes await their data and valuation rules. The microservices gateway has not been implemented or verified.
- The role-separated freeze implementation passed its existing regression. Target-environment role provisioning and the operator case dashboard remain open. Express organisation flows remain part of the approved product scope.
