# Trail notes

Use Node.js 24.22.0 and npm. Run `npm install`, then `npm run dev`. Open the local URL in a browser with the Navigation API. Select Calima, then use Back. Try changing the name in `src/app.ts`.

This is a client-rendered app. Run `npm run typecheck`, `npm run build` and `npm run preview` to try the production bundle. Static hosts must serve `index.html` for page requests like `/trails/Calima`.

Keep `adeptus-core-0.1.0.tgz` beside the manifest. It provides Adeptus locally. The remaining packages install from npm.
