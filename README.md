# Home Budget

A local-first household budgeting app built with React and TypeScript. Budget rules and calculations live in `src/domain` so they can be reused independently of the web UI. Investments support one-time contributions and recurring schedules such as SIPs or insurance payments. Light and dark appearance preferences are saved in the browser.

## Start locally

```sh
npm install
npm run dev
```

If `npm` is unavailable but `pnpm` is installed, use:

```sh
pnpm install
pnpm dev
```

The app stores the active budget in IndexedDB in the current browser profile. It does not require an account or a budget server. Use **Download backup** to save a portable JSON copy, and **Import backup** to restore one. Restore and reset actions identify when they replace local data. Excel exports contain a yearly summary plus income, recurring expenses, one-off expenses, and investments.

Local browser storage is not a recovery guarantee. Clearing site data, removing the browser profile, or losing the device can remove the budget. Keep an exported backup somewhere safe.

## Deployment

The project is a static Vite app and can be deployed to Vercel without a server-side budget database. Use `npm run build` as the build command and `dist` as the output directory.
