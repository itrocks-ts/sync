[![npm version](https://img.shields.io/npm/v/@itrocks/sync?logo=npm)](https://www.npmjs.org/package/@itrocks/sync)
[![npm downloads](https://img.shields.io/npm/dm/@itrocks/sync)](https://www.npmjs.org/package/@itrocks/sync)
[![GitHub](https://img.shields.io/github/last-commit/itrocks-ts/sync?color=2dba4e&label=commit&logo=github)](https://github.com/itrocks-ts/sync)
[![issues](https://img.shields.io/github/issues/itrocks-ts/sync)](https://github.com/itrocks-ts/sync/issues)
[![discord](https://img.shields.io/discord/1314141024020467782?color=7289da&label=discord&logo=discord&logoColor=white)](https://25.re/ditr)

# sync

Lets people on different devices edit the same HTML form together in real time.
It is designed to work independently of the host framework.

*This documentation was written by an artificial intelligence and may contain errors or approximations.
It has not yet been fully reviewed by a human. If anything seems unclear or incomplete,
please feel free to contact the author of this package.*

## Install and connect

```sh
npm install @itrocks/sync
```

Start the [standalone server](#standalone-applications) or connect the sync server to your HTTP application with the
[server setup](docs/dependencies.md). Add this to a browser module on the pages you want to synchronise.

```js
import { sync } from '@itrocks/sync/client'

const collaboration = sync()
```

Open the page in two browsers and edit the same form. By default, the client watches all forms and connects to
`/@itrocks/sync` on the current origin over WebSocket. Integrated servers use the application's authenticated user.
Forms are discovered automatically after a partial page update. Call `collaboration.destroy()` to stop the client,
remove its indicators and close its connection.

The page identity includes its origin and pathname. Forms use their name, ID, action or DOM position to distinguish them
on a page. Give forms stable, distinct identifiers if their position or surrounding markup varies between participants.
The client shares editable input values, checkboxes, radio groups, selects, textareas and contenteditable plain text.
File, password, hidden and button inputs remain local by default. A programmatic value assignment can be shared by
dispatching an `input` or `change` event. Native form resets are observed automatically.

## Choose plugins and collections

```js
import { cursor, fields, focus, hilight, naming, range, rows, sync } from '@itrocks/sync/client'

sync({
  endpoint: '/workshop/@itrocks/sync',
  plugins: [cursor(), fields(), focus(), hilight(), naming(), range(), rows()]
})
```

All options are optional. `endpoint` accepts a path on the page's origin or a complete WebSocket URL. The default
connects to `/@itrocks/sync` on the same host and port as the page. `server` is an alias for `endpoint`.
`selector` filters forms and defaults to `form`.
`debounce` defaults to `0`.
Set a positive number of milliseconds to group successive edits to the same field before sending.
`onStatus(status)` receives `connecting`, `connected` and `disconnected` as the WebSocket connection changes.
Leave `plugins` out to enable the eight default plugins, or pass an empty array to disable all functional plugins.
`ignore` is a CSS selector for controls to exclude. Set `session(form)` when the application already has a stable
room identifier for the selected form. Return an empty string to skip that form.

Use `inputPairs: '.object-lookup'` to share a text or search input with its adjacent named hidden input. Sync sends
the displayed label and hidden value together, and uses the hidden input's name when the visible input has no name.
The selector identifies which hidden values the application wants to share.
Pass `inputPairs: { selector, applied(input) { /* update the widget */ } }` if a widget needs to redraw after both
values are applied.

| Factory            | Behaviour                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------- |
| `columnOrder()`    | Shares the order of columns independently of row order.                                  |
| `cursor()`         | Shows the precise text cursor position of each remote user. Optional.                    |
| `fields()`         | Shares edited field values.                                                              |
| `focus()`          | Displays remote focus as a coloured border and a badge with the user's initials.         |
| `hilight()`        | Tints fields changed by other people. Requires `fields()`.                               |
| `naming()`         | Allocates HTML indices, updates label and ID references, and resolves naming collisions. |
| `presence()`       | Lists other people in the current form, even without field focus. Optional.              |
| `range()`          | Highlights the text ranges selected by remote users. Optional.                           |
| `reconciliation()` | Matches historical identities against the complete editable values of reloaded rows.     |
| `rowOrder()`       | Shares the order of existing rows independently of insertion and removal.                |
| `rows()`           | Shares row insertion and removal. `fields()` populates shared values on new rows.        |

With `hilight()`, a field takes the colour of the other person who last edited it if its value differs from what
your form loaded or what you last entered. Your own edit clears the colour and sets a new reference value.
The colour also clears when anyone restores the reference value.
The edit tint and the focus outline start at the field and use the first bordered element, list item, table cell
or collection item they encounter. If none is found before reaching the form, they use the field itself.
When several tinted fields share a surface, it uses the colour of the most recent of those edits.

Configure the local display with `focus({ badge: true, border: false, caret: false })`. The three options default to
`true`. `badge` shows initials and a name tooltip, `border` shows the coloured border, and `caret` controls the
remote text cursor when `cursor()` is enabled. Selection highlights and outgoing presence keep working with these
options. Use `onPresence(participants, form)` to receive presence updates for the form.

Add a container such as `<div class="participants"></div>` inside each synchronised form and enable the presence plugin.

```js
import { defaultPlugins, presence, sync } from '@itrocks/sync/client'

sync({ plugins: [...defaultPlugins(), presence({ selector: '.participants' })] })
```

The selector finds the first matching element inside each form and finds a replacement if the element is removed.
The plugin adds one badge per other person in the same room and removes it when their last connection leaves.
Each badge uses the same initials and colour as the focus badge and shows the person's name as a tooltip.
Style the selected element to set the badge spacing and layout. The badge elements use the
`.itrocks-sync-presence-badge` class.

Enable `cursor()` and `range()` independently or add both with `[...defaultPlugins(), cursor(), range()]`. Both work
in text inputs, textareas and contenteditable controls. The remote cursor stays solid and disappears when its field
or window loses focus. Hold Ctrl or Command while dragging to add a separate range in the same field.
Sync shares every range and draws any extra highlights the browser does not display. Multiple ranges
stay shared when switching windows. A single range clears when its window loses focus. Cursors and selections clear
on disconnect and stay out of the edit journal.
Focus, cursor and range messages carry field addresses as JSON objects when both peers support structured presence.
The `hello` and `join` messages negotiate the format with older peers.

`sync.autoCollections` is the default when `collections` is omitted. It detects table bodies and lists. Lists must
contain form controls or sit next to a row template. Items are direct `tr` children of a `tbody` and direct `li`
children of a `ul` or `ol`. Sync looks for `data-key` or `data-id` on the item, then for an input whose name ends in
`.id` or `[id]`, preferring hidden inputs. New rows without a business key receive a UUID.

For custom markup, pass an array of collection options. Set `selector` to match containers and optionally use
`items` to filter their children or `key` to select the element carrying the business identifier. Custom containers
use their direct children by default, with the same `tr` and `li` rules for table sections and lists.
For stable column identities when headings can change or repeat, give corresponding headers and cells a
`data-sync-column` identifier. An order that would split a merged table cell into noncontiguous columns is
left unapplied on that table.

Sync makes a blank clone of an existing row. For an empty collection, place a `<template>` containing one item next
to the list or table. `create` can select a template elsewhere or provide a `create(collection, change)` callback.
The callback may return an element, a single HTML element as a string, or insert a matching item. `change` provides
`collection`, `row`, `after` and `values`. The independent
`naming(row, collection)` option replaces automatic HTML naming when the naming plugin is active. The default
algorithm recognises variable indices in bracketed or dotted names. `naming(algorithm)` and
`reconciliation(algorithm)` accept the alternate algorithms described by their exported TypeScript types.

### Personal fields

Add `data-sync-personal` to an input, a group of controls or a form. With `fields()` enabled, devices signed in to
the same account share those values. Other fields still reach everyone authorised to edit the form.

```html
<form name="report">
	<input name="subject">
	<fieldset data-sync-personal>
		<textarea name="draft"></textarea>
	</fieldset>
</form>
```

The server checks access to the original form and uses the authenticated user ID to separate personal history.
Use stable, distinct IDs supplied by your server. The `@personal:` session prefix is reserved. Clients keep personal
edits local when a server lacks support. Personal fields exchange values only. Collection structure and the list
of people in the form remain shared. Adding the attribute cannot retract edits that were already shared.

### Components with a draft object

Use `syncModel(root, options)` when a component already manages its own draft and controls. The root must contain
a form or be a form itself. At registration the client reads `name` and `data-property` to identify fields.
Use `data-sync-personal="start pausedAt"` for personal properties represented by a single control or display.
Undeclared properties stay local.

```js
import { syncModel } from '@itrocks/sync/client'

const draft = {}
const model = syncModel(document.querySelector('form[name=report]'), {
	apply: values => Object.assign(draft, values),
	read:  () => draft
})
model.join('report:12')
```

Call `model.update(changes)` after a local edit. In `apply(values)`, merge incoming changes and refresh the view.
Call `model.join(key)` when switching records, `model.join('')` to leave and `model.destroy()` to stop.
When another device joins, its initial personal values only fill gaps in the existing draft.
Use a separate selector when running `sync()` on other forms on the same page.

### Editing alone

Sync keeps the WebSocket open while you are the only client on a form. Typing, changing rows, moving the cursor
and selecting text generate no messages. The client keeps the latest pending value per field and the structural
changes in memory. Each WebSocket connection carries a Sync ping and a WebSocket control ping every 30 seconds.

When a second tab or device joins, even for the same account, the client sends the pending changes with their
original timestamps and shares the current focus, cursor and selection. Live updates pause again when the last
other client leaves. Each form has its own participant list. Personal fields wait for another device or tab
of the same account.

### Reconnection and saving

Values use the latest corrected timestamp, with a deterministic tie-break. Two people can type into the same field.
The current winner is applied while the field is focused and the client preserves the selection when the control
supports it. Concurrent edits to the same text can replace each other.

Transactions are deduplicated by UUID. Each browser journal keeps the latest confirmed write per raw field address.
While a field awaits acknowledgement, new edits replace its one waiting value. Other fields can still update.
During live editing, the client sends a small ping after three seconds without an acknowledgement.
The server processes messages in order, so the client retries only writes still unconfirmed when the pong arrives.
The server keeps the latest write per raw field address and sends that value to joining browsers that need it.
On reconnection the browser and server exchange the parts of their journals that the other side is missing.
If partial navigation removes a form, the client finishes sending pending writes even when alone, then leaves.
The outbox keeps those writes until acknowledgement while releasing the old form's DOM and active journal.
Closing the tab discards any unsent changes.
The server stores journals in memory and briefly retains a journal for a detached write after the last peer leaves.
At least one surviving browser journal is needed to rebuild history that has
also been lost on the server.

Save the form normally through the application. When a browser reloads a saved row with a business identifier,
the reconciliation plugin compares its full editable values against historical values from the same collection.
Identical candidates are matched one at a time in stable identity order. Use business keys on existing records when
possible to make the identity independent of editable values and their ordering.

## it.rocks integration

Install `@itrocks/sync` in a standard it.rocks application running a framework version with Sync support.
The framework adds participant badges, cursors and selections to existing record editors using their existing
selectors, Fastify server and authenticated session. See the [it.rocks setup](docs/dependencies.md#itrocks)
for configuration.

## Standalone applications

With Node.js 24 or later, run the standalone WebSocket server from the installed package.

```sh
npx sync-server --port 3001
```

You can also run `npx @itrocks/sync --port 3001` without installing the package in a project. The command prints
the listening WebSocket URL and exits with a non-zero status if the server fails to start. The port defaults to
`3001`, and the WebSocket path defaults to `/@itrocks/sync`. Pass `--port 0` to pick an available port, `--host`
to change the listening address from `127.0.0.1`, or `--path /collaboration` to choose another WebSocket route.

If your forms are served on a different origin, point their browser module to the WebSocket server directly.

```js
import { sync } from '@itrocks/sync/client'

sync({ endpoint: 'ws://127.0.0.1:3001/@itrocks/sync' })
```

For clients on the same local network, start the server with `--host 0.0.0.0` and use the server's LAN address
in the browser module. The standalone server assigns a separate guest identity to each connection and keeps its
journal in memory. It accepts guest connections from any origin and exposes no ordinary HTTP pages. For HTTPS pages,
use a reverse proxy that supports WebSocket upgrades and set the browser URL to `wss:`.

See [server setup](docs/dependencies.md) for programmatic standalone, Node HTTP, Express and Fastify examples and
the generic transport contract. The native HTTP adapter uses `ws`. The Fastify adapter uses Fastify and the
optional `@fastify/websocket` dependency.

From a source checkout, `npm run build` compiles the package and `npm start -- --port 3001` runs the compiled
standalone server. `npm run dev -- --port 3001` runs it with a watcher for TypeScript edits.

## Interactive demo and development

From a source checkout with Node.js 24 or later, run:

```sh
cd demo
npm install
npm run build
npm start
```

Run `npm run build:demo` from the package root to compile the TypeScript and copy the client and server pages
and styles from `demo/src/` to `demo/dist/`. The dashboard opens from `demo/index.html`.
To start the demo launcher from the package root, run `npm run start:demo`.
Use `npm run dev` in `demo/` or `npm run dev:demo` from the package root to watch both source directories.
The development launcher rebuilds and restarts the server after a successful build.

Open the printed URL, normally `http://127.0.0.1:3001/`. Two clients share a supplies request. Client 1 and Client 2
are stacked on the left, and the server fills the height on the right. Change the title in one client and check it
in the other.
Each client shows the other person's badge to the right of **Request title** when **Presence** is enabled.
The **Server** panel lists and counts the clients connected to the session. **Server traffic** starts open and shows
messages moving between the server and up to six connected clients, selected by client number.
It shows how many distinct changes the server has forwarded, how many WebSocket messages it has exchanged and how
many transactions it still holds in memory for the room. The transmission counter includes the raw payload volume
received and sent by the server. Each outgoing message and its payload count once per recipient.
Select **Reset counters** to start a new count of forwarded changes, transmissions and bytes for the room.
The memory counter shows the current journal size. The counters return to zero when the room's last client disconnects.
Packets on each arrow are spaced apart. Consecutive changes from the same user can overlap. A repeated icon
that would have to wait is skipped when two copies of that icon are already moving or queued on the arrow.

Open **Server log** to see the raw messages exchanged with the server. JSON has syntax highlighting, and the sender,
recipients and UTC timestamp appear at the top right. For a batch, the timestamp shows the oldest transaction and the
tooltip shows the time span. Messages without transactions show when they passed through the server.
Matching coloured borders identify a message and its replies or forwards. A broadcast appears once with all its recipients.
Use the message icons to show or hide individual types.
The log keeps up to 1 MB of recent traffic, including entries hidden by filters, and follows new messages when scrolled
to the bottom. Select **Clear log** to empty the current view.
Open **Server code** and choose JS or TS with Fastify, Express or Standalone to see a runnable example.

To run the example on its own, copy **Server code** to `server.mjs` or `server.mts` and follow the commands in it.
Copy **Client code** as `client.js`, or save the TS example as `client.ts` and compile it to `client.js`.
Copy the **HTML** example as `index.html` in the same directory. With the example server running, open
`http://127.0.0.1:3001/` or open `index.html` directly from your file manager. Both share the same form.
The example server supplies the form, browser modules and the stylesheet packaged as `@itrocks/sync/demo.css`.

Choose between one, two, three or four panels. The three-panel views offer a full-width top panel or a
full-height right panel. The two-panel view starts with clients 1 and 2 stacked at full width.
**Add client** uses the first available client number and vacant panel.
Click a panel, including an empty one, to select its position. Choose a tab to show it in the selected empty panel.
In a full grid, selecting a hidden tab brings it into the selected position. Visible panels can swap positions in the grid.

**Open in new window** moves a panel to its own window. **Bring back here** returns it to the dashboard.
Select the network button in a client or server panel header to cut its WebSocket connection. Select it again to
restore the connection. A server cut applies to the whole room. **Server traffic** marks the affected links in red
at the end where the cut was made. Changes made while disconnected sync when the connection returns.
Double-click or hold a client's **Open in new window** button to offer to open all hidden clients in a single window
with one tab per client. Closing a client with its cross or closing its window removes its dashboard tab.
Double-click or hold a cross to offer to close every client. The server view stays where it is. The browser's pop-up
settings may require permission to open a separate window.

The dashboard URL keeps the selected plugins, panel positions and open sections. **Copy demo link to clipboard** in the
top-right corner shares these settings. `c1=1` places client 1 in the first panel, `c8=` leaves client 8 out
of view and `w2` opens client 2 in a separate window. `s=4` places the server in the fourth panel and `ws`
opens it in its own window. The link restores the clients listed in it. If the browser blocks
restored pop-ups, select **Open saved windows**.
The link includes `stp=0` when **Server traffic** is closed, `slp=1` when **Server log** is open, `scp=1` when
**Server code** is open and `cp1=1` when **Client code** for client 1 is open. Each client has its own `cp`
parameter, using its number.
Opening the copied link starts a new collaboration room with those settings.

Select plugins independently in the dashboard's left-hand menu. The selection applies to its embedded and detached
clients. **fields** shares values and **hilight** colours values changed by someone else. **focus** shows the active
field, **cursor** shows the exact position in the text, and **range** highlights selected text. Try these plugins in
the request title or notes.
Hold Ctrl or Command while dragging to add a separate range. The demo keeps sharing all ranges when you switch
panels. Collection plugins
show a table of requested items and a list of delivery instructions. Use **Client code** to see the current
configuration. On the same browser origin, the `programmingLanguage` storage key shares the JS, TS or HTML preference
with the table and edit-components demos. The server adapter choice uses `webServer`. Select the **Server** tab to
reopen its view. The dashboard can hold up to 100 client tabs.

Drag a column header to reorder the items table. With `columnOrder` enabled, the new order appears in the
other clients.

The local dashboard keeps its HTTP address while the active launcher picks an available WebSocket port on
`localhost`. Launching another copy from the same checkout leaves it on standby. Its terminal prints a link to
its server view. If the active launcher stops, a standby takes over, publishes its port and existing browser
clients reconnect. Each launcher's server view reports its status and explains any inactivity. The browser shares
the published address through `localStorage` on the dashboard's origin.

With a local static web server such as Apache, serve the package checkout and open `demo/` over HTTP
on `localhost`. Keep `npm run start:demo` running. The page discovers the local launcher and connects directly to its
WebSocket port.

For a second device on the same network, run `HOST=0.0.0.0 PORT=3001 npm run start:demo`. Open the dashboard through the
server's LAN address and share the full dashboard URL, including its session identifier, with the other device.
New visits without a session identifier start separate sessions. For an online demo, serve the page and the
`/@itrocks/sync` WebSocket route through the same HTTPS origin. If a reverse proxy serves the demo, forward
the `server-runtime` and `server-status` HTTP routes as well as the WebSocket upgrade to the Node dashboard
listener. Stream responses to `server-status?traffic=1` without buffering. The demo uses sample participant identities.

See [test suites](docs/testing.md) for the fast regression checks, full matrix, visual checks and browser setup.

[Main specification](docs/spec.md) · [Architectural addendum](docs/spec-addendum.md) ·
[Dependency addendum](docs/spec-addendum-dependencies.md)
