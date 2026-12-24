# Connecting other systems (API v1)

Let a MES, BI tool or HR system read history, alarms and recipes, manage users, or sign operators in on a panel. The API is stable: addresses and field names stay the same in v1. It never writes to the PLC.

| You want to | Go to | Scope |
|---|---|---|
| Read recorded values | [Historian samples](#historian-samples) | `history:read` |
| Read old alarms | [Alarm history](#alarm-history) | `alarms:read` |
| Read recipes | [Recipes](#recipes) | `recipes:read` |
| Read users | [Users](#users) | `users:read` |
| Add, change or delete users | [Users](#users) | `users:write` |
| Sign someone in on a panel | [Panels](#panels-sign-users-in-and-out) | `sessions:write` |

## Giving a system access

![The Create token dialog for an API token.](images/admin-tokens-api.png)

1. **Open Settings** in the Manager and click **Create token** at **Tokens**.
2. **Choose the kind API** and type a name, such as *Power BI*.
3. **Tick only the scopes it needs.**
4. **Click Create token** and copy the token. It is shown **once**. The dialog also gives you a `curl` command to test with.

Give every system its own token, so you can revoke one without touching the others. A token works for every project on the device.

### Scopes

They are in the table at the top. `users:write` does *not* include reading: a system that syncs users needs both.

## Making a request

An address is `/api/v1/projects/<project id>/…` on your device. The id is in the project's own address: `/runtime/<id>/`.

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://hmi.local:8443/api/v1/projects/line-a/recipes"
```

For your own scripts you can use the device-admin password. It opens everything:

```bash
curl -u "admin:$DEVICE_ADMIN_PASSWORD" \
  "https://hmi.local:8443/api/v1/projects/line-a/recipes"
```

Passwords of project users and MCP tokens do not work here. The project need not run, except for [panels](#panels-sign-users-in-and-out).

| Status | Means |
|---|---|
| `200` | Done |
| `401` | No credential, a wrong or revoked one; or, for a panel, a wrong username or password |
| `403` | The token lacks the scope |
| `404` | No such project, user or open panel |
| `409` | `users.json` is damaged, or the project is not running (panels) |
| `422` | Something in the request is wrong; `detail` says what |
| `429` | Five wrong passwords. Wait a minute (`Retry-After`) |

### Times

Write `2026-11-03T08:00:00` (UTC unless you add an offset), `now`, or a time ago: `-30s`, `-15m`, `-1h`, `-7d`. Answers are always in UTC.

### Long lists come in pages

```json
{ "items": [ ... ], "nextCursor": "eyJrIjoi..." }
```

Send the same request again with `&cursor=<nextCursor>`, until `nextCursor` is `null`.

**To stay up to date**, do not keep the cursor. Ask again with a new `start`:

| Data | Set `start` to | Then drop |
|---|---|---|
| Samples | One minute before your newest `timestamp`, because they are stored with a small delay | Rows you have, by `variable` and `timestamp` |
| Alarms | Your newest `clearedAt` | Alarms you have, by `id` |

**As a spreadsheet:** add `&format=csv`. The cursor is then in the `X-Next-Cursor` header. Text that starts with `=`, `+`, `-` or `@` gets a `'` in front, so it does not run as a formula.

## What you can read and change

### Historian samples

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://hmi.local:8443/api/v1/projects/line-a/history?variables=LinePLC:Tank/Level,LinePLC:Tank/Temp&start=-1h"
```

| Parameter | Value |
|---|---|
| `variables` | One or more [recorded](historian.md) variables, with commas |
| `start` | Required |
| `end` | Default `now` |
| `limit` | Per page. Default `1000`, at most `10000` |

You get every sample, oldest first: `{ "variable", "timestamp", "value" }`.

### Alarm history

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://hmi.local:8443/api/v1/projects/line-a/alarms/history?start=-7d&format=csv"
```

You get every *cleared* alarm in that time, oldest first: code, level, title, when it came and went, and `acked`, `ackedAt` and `ackedBy`. Active alarms are not included. The project keeps the last 500. `limit` is `100` by default, at most `500`.

### Recipes

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://hmi.local:8443/api/v1/projects/line-a/recipes"
```

You get all types with their parameters and datasets, and which one was loaded last.

### Users

**List** users and groups:

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://hmi.local:8443/api/v1/projects/line-a/users"
```

Each user is `{ "id", "username", "groups", "passwordSet" }`.

**Add or change** one:

```bash
curl -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"username": "jdoe", "password": "a-long-password", "groups": ["operator"]}' \
  "https://hmi.local:8443/api/v1/projects/line-a/users/jdoe"
```

Send only what changes. A new user needs a group that exists, and a password to sign in. Ids and usernames use letters, digits, `-` and `_`, and each username exists once.

**Delete** one:

```bash
curl -X DELETE -H "Authorization: Bearer $TOKEN" \
  "https://hmi.local:8443/api/v1/projects/line-a/users/jdoe"
```

`guest` cannot be deleted, and never gets a password or another group.

Changes work at once. A deleted user, or one with a new password, is signed out on all panels; new groups apply immediately. An open editor shows the new list, or a banner if it has unsaved changes.

### Panels: sign users in and out

For a badge reader, or a MES at shift change.

1. **Give the panel a name.** Set its start address to:

```text
https://hmi.local:8443/runtime/line-a/?panel=line-a-1
```

2. **Check that it is open:**

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://hmi.local:8443/api/v1/projects/line-a/panels"
```

```json
{ "panels": [ { "name": "line-a-1", "connections": 1, "users": ["guest"] } ] }
```

3. **Sign someone in** with their own username and password:

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"username": "jdoe", "password": "their-password"}' \
  "https://hmi.local:8443/api/v1/projects/line-a/panels/line-a-1/login"
```

You get `{ "panel", "username", "groups" }`, and the screen changes at once.

4. **Sign out again:**

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" \
  "https://hmi.local:8443/api/v1/projects/line-a/panels/line-a-1/logout"
```

You get `{ "panel", "signedOut" }`. The panel goes back to the auto-login user.

| About | Good to know |
|---|---|
| Names | Letters, digits, `-` and `_`, at most 64. Kept on a reload, gone when the tab closes |
| Same name on two screens | They sign in and out together. A screen that opens later starts as the auto-login user |
| User admins | Get `403`. They sign in on the screen itself |
| Wrong passwords | Five in a row lock that username for a minute, on the panel too |

> [!WARNING]
> **A panel name proves nothing.** Anyone who can reach the screens can open that name and receive its sign-ins. Use this only on a trusted network, with panels nobody else controls. See [Network access](network-access.md).

## Keeping it safe

1. **Turn on [HTTPS](https.md)** before a system uses the API over a network. Otherwise anyone on it can read the token.
2. **One token per system**, with as few scopes as possible. `users:write` can make anyone an admin; `sessions:write` can sign anyone out.
3. **Store it like a password**, not in a shared script or a ticket.
4. **Revoke what you no longer use** at **Settings › Tokens**. Tokens do not expire. Changing the device-admin password revokes them all.

Other addresses the app uses can change in any release. Build only on `/api/v1`.
