# Server and integration setup

*This documentation was written by an artificial intelligence and may contain errors or approximations.
It has not yet been fully reviewed by a human. If anything seems unclear or incomplete,
please feel free to contact the author of this package.*

Every server adapter accepts `getUser(request)`. The callback receives the WebSocket upgrade request and resolves
the user through your application's authentication, for example through a server-side session associated with a
cookie. Return `{ id, name }` synchronously or asynchronously, or return an empty result to deny the connection.
Keep the ID stable across browsers and tabs.

When a client joins a form over WebSocket, it sends the form's collaboration key. For forms with record-level
permissions, supply `authorizeSession({ request, session, user })` and use `session`, the opaque form key, to
check the user's access through your own trusted record lookup.

The built-in route defaults to `/@itrocks/sync`. Use the same `path` in the server configuration and `endpoint`
in the browser configuration when mounting under a prefix. Browser traffic uses `wss:` for an HTTPS page.
When terminating TLS upstream, forward WebSocket upgrades to the adapter.

A shared `replaySecret` preserves the original authenticated author of transactions recovered after a server
process restart. The default key lasts for the current process. Keep the configured key private and stable across
instances meant to recover each other's history. Unverified replays are attributed to the currently authenticated user.

## it.rocks

Add `@itrocks/sync` and start the application normally. With framework version 0.25.0 or later, the package's
configuration enables the route and browser script automatically. In two signed-in browsers, open the editor
for the same saved record. Form discovery uses existing selectors and works with partial page navigation.
New record editors stay local until there is a saved record to share. The framework uses the current HTTP
session and a successful edit render to authorise access to the record's room.

Set `sync.enabled: false` in application configuration to disable the integration. When a reverse proxy passes
a public prefix through to Fastify, set `sync.path` to the forwarded WebSocket route, such as
`/workshop/@itrocks/sync`. For a proxy that strips the public prefix, forwarding WebSocket upgrades to the
default route is sufficient.

The package installs `@fastify/websocket` as an optional dependency. Install it explicitly when your install
omits optional dependencies and you use the Fastify adapter.

## Standalone server

Run the [standalone command](../README.md#standalone-applications) for a separate WebSocket listener. To run it
from Node.js, use the same factory as the command and start the returned HTTP server.

```js
import { createStandaloneServer } from '@itrocks/sync/standalone'

const { server } = createStandaloneServer()
server.listen(3001, '127.0.0.1')
```

`createStandaloneServer(options?)` returns `{ server, close }`. You can supply an existing Node HTTP `server`,
replace the default guest identity through `getUser`, or set `authorizeSession`, `path` and `replaySecret`.
Use `createStandaloneServer({ path: '/collaboration' })` or `sync-server --path /collaboration` to change the route.
The returned `close()` removes the sync route and closes WebSocket connections. Call `server.close()` to stop
the HTTP listener.

## Native HTTP adapter

Install Sync and save this as `server.mjs`. The example gives local test clients a guest identity. Supply your
existing authentication callback and request handler when using it for application data.

```js
import { createServer } from 'node:http'
import { sync } from '@itrocks/sync/websocket'

const server = createServer((_request, response) => response.end('Sync is ready.'))

sync({
  server,
  getUser: () => ({ id: 'guest', name: 'Local Guest' })
})

server.listen(3001, '127.0.0.1')
```

Run `node server.mjs` to start the HTTP listener and its WebSocket endpoint.
For a ready-to-use HTML form and static asset server, run the
[interactive demo](../README.md#interactive-demo-and-development).
With an HTTPS server, use the same `sync({ server, getUser })` call with the Node HTTPS instance.
The returned `close()` removes the sync route and closes its connections.

The optional `onTraffic(request, event, origin?, message?, bytes?)` callback observes WebSocket upgrades, closures, incoming
messages and outgoing messages (`connect`, `disconnect`, `incoming` and `outgoing`). Each incoming message has an
origin with its identifier, upgrade request and a `done` promise that resolves after processing.
Outgoing messages carry the origin that triggered them, including
when the server broadcasts to other clients. Incoming and outgoing events include the payload size in bytes.
For text messages, the callback also receives the message as a string.
This option is also available on the standalone and Express adapters.

The optional `onJournal(session, stored)` callback is available on all server adapters. It reports the
size of the session journal after a batch is processed and reports zero when the server discards the journal.

## Fastify

Install `@itrocks/sync fastify @fastify/websocket`. The adapter registers its own WebSocket route before
`listen()` and uses an existing `@fastify/websocket` registration when present.

```js
import fastify from 'fastify'
import { sync } from '@itrocks/sync/fastify'

const server = fastify()
server.get('/', () => 'Sync is ready.')
sync({
  server,
  getUser: () => ({ id: 'guest', name: 'Local Guest' })
})
await server.listen({ port: 3001, host: '127.0.0.1' })
```

## Express

Install `@itrocks/sync express`. For TypeScript, also install `@types/express`. Pass the Node HTTP server returned
by `app.listen()` or constructed with `createServer(app)`. The adapter handles upgrades on that server.

```js
import { createServer } from 'node:http'
import express from 'express'
import { sync } from '@itrocks/sync/express'

const app = express()
app.get('/', (_request, response) => response.send('Sync is ready.'))
const server = createServer(app)
sync({
  server,
  getUser: () => ({ id: 'guest', name: 'Local Guest' })
})
server.listen(3001, '127.0.0.1')
```

## Custom WebSocket transport

Use `createSyncServer({ getUser, authorizeSession, replaySecret })` from `@itrocks/sync/server`
when the host already routes WebSockets. For each accepted upgrade, pass a
`ServerSocket` and the corresponding request to `engine.connect(socket, request)`. Implement
`send(message)`, `close(code, reason)`, `onMessage(listener)` and `onClose(listener)` in the
socket adapter. Messages are UTF-8 JSON strings. Call `engine.close()` when the host shuts down.

The core accepts opaque functional transactions and shares only their envelopes. The transport and authentication
are independent of the client's plugins.
