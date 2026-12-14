# Trail notes

Use Node.js 24.22.0 and npm. Run `npm install`, then `npm run dev`. Open the local URL and select Calima. Reload `/trails/Calima` with JavaScript disabled to see the server-rendered page. With JavaScript enabled, browsers with the Navigation API can follow the link without a document reload.

Edit the pages in `src/app.ts`. The `adeptus()` plugin in `vite.config.ts` provides the HTML shell and both entry modules. Run `npm run typecheck`, `npm run build` and `npm start` to try the production server at `http://127.0.0.1:3000`.

Keep `adeptus-core-0.1.2.tgz` beside the manifest. It provides Adeptus locally. The remaining packages install from npm.
