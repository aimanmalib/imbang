# Security policy

Imbang runs on the QoreChain diana testnet only. Its tokens have no value, but I still want to hear about anything that
breaks the limits it promises.

## Reporting

Please do not open a public issue. E-mail hello@sasateguh.com with "Imbang security" in the subject. Say what you
found, how to reproduce it, and what it lets an attacker do. I aim to answer within 7 days.

## In scope

- `contracts/src/`: registering a mandate without the manager's valid ML-DSA-87 signature, replaying one, paying
  anyone but the mandate's producer, paying above its caps or after its deadline, or closing a mandate with a false report.
- The chain settings in `config/imbang.json`: a way for the agent's keys to move fUSD beyond what README "Limits" states.
- `server/`: getting around the demo rations, forging the client IP, or reading the demo keys.
- Anything in the repository or its history that looks like a secret.

The threat model is in [`docs/threat-model.md`](docs/threat-model.md).

## Out of scope

- The QoreChain chain itself, fUSD and Mentari's contract. Report those to their owners.
- The known limit in README "Limits": the agent key can send up to 1 fUSD per transaction, 3 per day, to any address.
- Denial of service against the demo host.

## Supported versions

Only the latest commit on `main`. The vault cannot be upgraded; a fix means a new deployment, recorded in
[`CHANGELOG.md`](CHANGELOG.md) and `docs/decisions.md`.
