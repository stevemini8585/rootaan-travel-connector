# ROOTAAN Travel Connector

**Does a changed itinerary mean you need another eSIM?** A travel planner can check the dates and data you already have, identify uncovered days, and add the estimated extra cost to a trip budget. The connector runs locally with Node.js 22+ and has no package dependencies.

[한국어 안내](README.ko.md) · [Example trip](examples/trip.json) · [MCP client configuration](examples/mcp.json) · [Input schema](contract.mjs)

> **Ad disclosure** — Optional prices cover Yoho Mobile data-only eSIMs. ROOTAAN may earn a commission if the traveller purchases through its site. Preserve the disclosure with results. The traveller chooses whether to open a comparison or buy.

## Try the offline example

```sh
git clone https://github.com/stevemini8585/rootaan-travel-connector.git
cd rootaan-travel-connector
node examples/demo.mjs
node --test test/*.test.mjs
```

The example starts with seven days in Japan and 7 GB of usable data. The first check returns `covered` and USD 0 in extra data costs. The traveller then adds one day in Taiwan. The second check identifies a 1 GB gap on January 9. Offline prices stay unknown (`null`).

## Connect a travel assistant

For an MCP client supporting local stdio servers, merge the entry in [examples/mcp.json](examples/mcp.json) into its configuration. Replace the path with the absolute location of `server.mjs`. Use an absolute path to Node if needed. Restart the client and check that `tools/list` exposes **budget_trip_data**. The server listens on stdin and opens no port.

Try asking “I already have 7 GB for Japan, January 2–8, 2027. I need 1 GB per day. If I add Taiwan on January 9, which days need more data?” Pass [the example JSON](examples/trip.json) as tool arguments to reproduce the calculation. With a stateless client, include `previous` to compare revisions.

| Traveller intent | Planner action |
| --- | --- |
| A return flight moves by one day | Compare the old and new dates against the plan expiry, even if trip length stays the same. |
| A destination is added | Check that territory and account for any shared balance already consumed. |
| The traveller gives a spending cap | Include known expenses and only the additional data spend. Report remaining USD. |
| The traveller wants to compare data costs | With permission, compare uncovered dates, split plans and a full replacement. |
| Current data covers the trip | Explain the zero extra spend and stop. |
| The request concerns flight booking, a phone number or general sightseeing | Use a suitable specialist or ask for clarification. |

## React to itinerary updates in Node.js

A host application can call `plan(snapshot)` once or subscribe to normalized trip updates. Use one subscription per trip. The host supplies new snapshots. The connector does not read mail, tickets, booking accounts or calendars.

```js
import { readFile } from 'node:fs/promises'
import { attachPlanner } from './index.mjs'

const { previous, ...trip } = JSON.parse(await readFile('examples/trip.json', 'utf8'))
let update
const detach = attachPlanner(
  receive => { update = receive; return () => { update = undefined } },
  result => console.log(result.status, result.gaps, result.cost),
  { onError: () => console.warn('Check trip inputs') }
)
await update({ ...trip, legs: previous })
await update(trip)
detach()
```

Attach the callback to the planner's own change event for automatic rechecks. Each new event supersedes pending work. Identical unexpired quotes are reused in memory. `revisionDeltaUSD` compares two known, still valid incremental costs when the host uses the subscription's previous itinerary. Dispose of the subscription when the trip ends.

## Optional price checks

Local calculation is the default. To request estimates, enable **both** controls.

1. Add `"--allow-quotes"` after the script path in MCP `args`, or pass `{ allowQuotes: true }` as the options to `plan` or `attachPlanner`.
2. Set `quote: true` only for a check the traveller has authorized. Confirm the data balance, device compatibility, voice requirements and hotspot needs first.

The connector sends HTTPS POST requests to `https://rootaan.com/api/esim`. Each body contains only country codes, days, GB, hotspot requirement and language. There can be up to seven distinct queries per check, two in parallel. These aggregates can reveal destinations and trip length. Normal network metadata such as the source IP is visible to the service. Dates, plan balance, expense amounts and booking details are excluded from the request body. The host and its AI provider can see whatever the host submits and receives. Never pass names, tickets, phone numbers, payment details or identifiers.

## Interpret the result

- `covered` means existing data suffices under the stated assumptions. `confirm` lists missing facts in `ask`. Missing `owned` means unknown. Use `owned: []` only for a confirmed absence of coverage.
- `local_only` reports gaps without prices. `incompatible`, `no_budget` and `over_budget` stop recommendations. `no_match` means no complete eligible combination was returned. `unavailable` means a quote failed validation or could not be obtained. Never turn unknown amounts into zero.
- `matched` ranks eligible options by incremental USD cost. `savingUSD` is a positive difference against a returned full replacement when available. Compare only before `expires` (Unix seconds). Recheck terms, switching, activation, taxes, speed limits and final price. Only show the first-party review URL for a voluntary visit. No automatic redirect, checkout or purchase.
- The comparison uses up to ten returned options per query from one provider. It checks a single replacement, a combined gap plan, individual gaps and adjacent pairings for three gaps. It assumes existing data is used first and cannot be refunded. It does not exhaust all possible plans or allocation strategies.

### Input limits

One to three consecutive stays with distinct [territory codes](territories.mjs), up to 365 days and 1,100 GB total. Assign each local calendar day to one stay, including the arrival and departure days. State the total GB per stay, at least 0.1 GB, in increments of 0.001 GB. Usage is spread evenly, in decimal MB. Small quote requests round up to 0.1 GB. Only one shared existing balance is supported. Specify confirmed usable GB across up to twenty territories, with inclusive validity dates. Enter USD amounts to the cent, including sunk costs in `expensesUSD`. Do not infer coverage from a country code alone.

### Scope

This repository contains the connector, examples and tests. No general redistribution license is granted for the new connector. The separate territory-list notice is in [NOTICE.txt](NOTICE.txt).
