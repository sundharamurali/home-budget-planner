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

## Optional Google Drive backup

Google Drive backup is optional. Local IndexedDB remains the immediate save location. When connected, the app creates a visible `Home Budget` folder and `Home Budget Backup.json` file in the user's Drive, then syncs changes while the app is open. A new device can restore that file. If the local and Drive copies differ, the app asks which copy to keep. The Google authorization token is held in memory for the current session; reconnect after reloading the app or when Google access expires. The app does not store refresh tokens or send budget contents to its own server.

The browser requests the narrow `drive.file` permission. The Vercel function at `api/google/token.ts` only exchanges Google's one-time authorization code for a short-lived access token. Budget data travels from the browser directly to Google Drive.

Copy `.env.example` to `.env.local` for local settings. Set `VITE_GOOGLE_CLIENT_ID` in Vercel so Vite can include the public client ID in the browser build. Set `GOOGLE_CLIENT_SECRET` in Vercel's Development, Preview, and Production environments; `vercel dev` reads the Development value for the token exchange function.

```env
VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-google-client-secret
```

Never add `VITE_` to the client secret. Vite exposes `VITE_` variables in the browser bundle. `.env.local` is ignored by Git. For local testing of the full OAuth and Drive flow, run `vercel dev` so the `/api/google/token` function is available; `npm run dev` starts only the Vite frontend.

In Google Cloud Console, configure the OAuth client as a **Web application**. Add the local origin `http://localhost:3000` and your production Vercel origin (for example, `https://home-budget-planner-iota.vercel.app`) under **Authorized JavaScript origins** and **Authorized redirect URIs**. Use the actual origin where you open the app, with no path or trailing slash. If you use a different local port or a custom production domain, add that origin too. The Vercel response header in `vercel.json` enables Google's authorization popup to return to the app.

## Deployment

The project is a static Vite app and can be deployed to Vercel without a server-side budget database. Use `npm run build` as the build command and `dist` as the output directory.
