# Test suites

*This documentation was written by an artificial intelligence and may contain errors or approximations.
It has not yet been fully reviewed by a human. If anything seems unclear or incomplete,
please feel free to contact the author of this package.*

Use Node.js 24 or later. From the source checkout, run `npm install`. For browser suites, install the Playwright
browser once with `npx playwright install chromium`. The test servers listen on ephemeral loopback ports.

| Command                      | Coverage                                                                      |
| ---------------------------- | ----------------------------------------------------------------------------- |
| `npm test`                   | Unit and functional suites without a browser.                                 |
| `npm run test:quick`         | Unit and functional suites plus the demo smoke scenarios.                     |
| `npm run test:unit`          | Clock, journals, debounce, order, naming and reconciliation algorithms.       |
| `npm run test:functional`    | WebSocket, Fastify, Express, access, acknowledgements, presence and recovery. |
| `npm run test:e2e`           | Demo workflows, including standby takeover through the local launcher.        |
| `npm run test:browser`       | Browser client and plugin scenarios, including recovery and multi-user focus. |
| `npm run test:matrix`        | 1024 plugin subsets with two clients and applicable saved-copy replay.        |
| `npm run test:cross-browser` | Chromium and Firefox editing the same form, with DOM comparison.              |
| `npm run test:visual`        | DOM and captures on mobile and desktop, plus remote focus rendering.          |
| `npm run test:all`           | All suites, including the mixed-engine session.                               |

For `test:all` and `test:cross-browser`, also install Firefox with `npx playwright install firefox`.
Use `SYNC_BROWSER=firefox` to run the same-browser suites in Firefox. Set `SYNC_BROWSER_EXECUTABLE` to use a
compatible system browser for a same-browser suite.
Set `SYNC_SCREENSHOTS=/path/to/output` with the visual suite to keep the paired PNG captures and full
demo screenshots.

Visual checks compare field values, IDs, names, label associations and structural order.
The screenshot comparison uses the same viewport and scroll position, with author tints, pointer and focus state
cleared. The demo workflow tests check that each client sees the other client's edit colours.
A capture comparison accepts minor antialiasing differences (up to eight levels per channel on 0.5% of pixels).
The presence suite separately checks the participant-specific badges and striped border, including their
removal on blur or disconnect.

## it.rocks integration

In an it.rocks application with the Sync, framework, Fastify, Compose and edit-components checkouts installed
under `node_modules`, build the framework packages and run `npm run test:itrocks` from the Sync checkout.
The browser suite starts an isolated framework server with its own sessions and fixture records.
