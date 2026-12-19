# Third-party notices

nextjs-local-first is licensed under Apache-2.0 (see `LICENSE` and `NOTICE`). It contains no third-party
source code. It uses these packages, installed from npm and not included in this repository:

| Package | Licence | Used for |
|---|---|---|
| [jose](https://github.com/panva/jose) | MIT | Signing and verifying session tokens (`src/lib/auth/session.ts`) |
| [server-only](https://www.npmjs.com/package/server-only) | MIT | Keeping the sign-in guards out of client bundles (`src/lib/auth/current-user.ts`) |

Peer dependencies, which the app that copies this code already has:

| Package | Licence |
|---|---|
| [Next.js](https://github.com/vercel/next.js) (`next`) | MIT |
| [React](https://github.com/facebook/react) (`react`, `react-dom`) | MIT |

Next.js itself installs two packages under other licences, which an app should know about although this
code does not use them:

- `sharp` and its prebuilt `@img/sharp-*` binaries (Apache-2.0; the binaries bundle libvips under
  LGPL-3.0-or-later), used by Next.js image optimisation.
- `caniuse-lite` (CC-BY-4.0), browser support data used by the build.

Development only: `typescript` (Apache-2.0), `tsx` (MIT) and `esbuild` (MIT), `dotenv` (BSD-2-Clause),
`@types/node` and `@types/react` (MIT).

Node.js's built-in `node:sqlite` module embeds SQLite, which is in the public domain.

`pnpm licenses:check` fails when a production dependency has a licence outside the permissive allow-list.
