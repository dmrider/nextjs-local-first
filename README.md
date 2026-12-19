# nextjs-local-first

Reference code for a local-first Next.js app that keeps its data in one SQLite file on the machine it runs
on, with Node's built-in `node:sqlite` (no native addon to build). It holds the server-side parts that such
an app needs before its first feature:

- **Database:** one connection, nested transactions (`withTransaction`, savepoints inside), side effects
  after commit (`afterCommit`), and numbered SQL migrations that several processes can run at once.
- **Audit log:** append-only (SQLite triggers refuse UPDATE and DELETE), hash-chained with a keyed HMAC so an
  edited or removed entry is found, written in the same transaction as the change, with a CSV export and
  de-duplicated "record viewed" entries.
- **Sign-in:** scrypt password hashes, a lockout keyed by a keyed hash of the username, 8-hour sessions
  (JWT in a cookie, with `jose`), sessions ended by a password change, and a forced change after a reset.
- **Roles and permissions:** roles are protected groups, a permission matrix in code, `requirePermission()`
  for pages and Server Actions, owners for custom groups, and a guard that keeps at least one active Admin.
- **Encrypted fields:** AES-256-GCM with a key from the environment, and a blind index to find duplicates and
  exact matches without decrypting.
- **Configuration pack:** per-customer choices in a folder of JSON files, validated when loaded (every
  problem listed), with limits kept in code, and hashed so each output records the settings it was made
  with.

## Status: reference code, not maintained

This is published once, as a worked example to copy from. It is not a package and has no releases: copy
the files you need into your app and make them yours. Issues and pull requests may never get a reply.

It has no pages. A sign-in page, an admin screen and the audit viewer depend on the app's design, so the
code stops at the functions they call (`attemptSignIn`, `requirePermission`, `listAuditEntries` and so on).

## Requirements

- Node.js 22.13 or later (`node:sqlite` without a flag).
- A Next.js app (16 or later) to copy it into; `next`, `react` and `react-dom` are peer dependencies.

## Try it

```bash
pnpm install
cp .env.example .env          # then fill in SESSION_SECRET and FIELD_ENCRYPTION_KEY
pnpm test                     # node --test over src/**/*.test.ts, each test on a throwaway database
pnpm typecheck
pnpm db:migrate               # creates ./data/app.db
pnpm seed-admin admin 'a long password'
pnpm audit:verify             # walks the audit hash chain
pnpm config:check             # checks the configuration pack
```

`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` prints a suitable
`FIELD_ENCRYPTION_KEY`; use at least 32 random characters for `SESSION_SECRET`.

## Where things are

| Path | What it is |
|---|---|
| `src/lib/db/` | `client.ts` (connection, `withTransaction`, `afterCommit`), `migrate.ts`, `migrations/*.sql` |
| `src/lib/audit/` | `audit.ts` (the one writer), `chain.ts` (hash chain and verifier), `events.ts` (event names, an example list), `query.ts` (reading, CSV), `views.ts` (record views) |
| `src/lib/auth/` | passwords, sessions, the lockout, `attemptSignIn`, users, groups, roles, and the guards in `current-user.ts` |
| `src/lib/access/permissions.ts` | the permission matrix, an example for three roles (Member, Reviewer, Admin) |
| `src/lib/crypto/fields.ts` | encrypted fields and the blind index |
| `src/lib/config-pack/` | the pack loader (`pack.ts`) and the example pack's checks (`settings.ts`) |
| `config/packs/example-shop/` | a made-up configuration pack |
| `src/lib/records/` | an example domain module that uses all of the above together |
| `scripts/` | migrate, seed the first Admin, break-glass password reset, verify the audit chain, check the pack, check licences |

## The patterns

The code above is one way to build these. The rules that matter, whatever the stack:

1. **Every change writes its audit entry in the same transaction**, so both commit or neither does. Do slow or
   async work (hashing a password, reading an upload) before the transaction; run side effects that cannot be
   undone (deleting a file) after commit.
2. **The audit log holds ids, counts and usernames, never personal data or text a user typed.** It can never
   be edited, so nothing in it can ever be removed.
3. **Event names are `<subject>.<verb>`** in one list; the category is derived from the name, never passed.
4. **Check the permission on the server at every entry point.** Hiding a button is a convenience, never the
   check. Who holds a role is data; what a role may do is code, with a test that lists the whole matrix.
5. **Keep at least one active Admin**: refuse any change that would leave none.
6. **An unknown username locks exactly like a real one**, and nothing typed in the username box is stored.
7. **A password change ends every other session** (`password_changed_at`); a reset forces the person to choose
   their own.
8. **Encrypt sensitive fields with a key that is not in the database**, and normalise a value before taking its
   blind index.
9. **Per-customer choices live in the configuration pack, not in code.** It is refused when it has problems,
   never clamped; its hash is stored with each output it shaped; `CHANGES.md` says why each change was made.
10. **Each migration runs in its own transaction that re-checks it is still pending**, because every process
    start runs them and several can start at once.

Known limits: the hash chain does not detect the newest entries being deleted (nothing after them points
back), nor someone who has both the database and the `.env` file. One SQLite connection per process means
long transactions block other requests; keep them short and synchronous (`withTransaction` refuses an
async callback).

## Licence

Apache-2.0. Copyright 2026 Diego Tovar. See `LICENSE`, `NOTICE` and `THIRD_PARTY_NOTICES.md`.
