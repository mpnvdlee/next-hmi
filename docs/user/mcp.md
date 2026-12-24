# AI agents over MCP

Let an AI assistant work on your project: add pages, place widgets, bind variables, add alarms or translate texts. It connects straight to your own device, over the MCP standard.

> [!IMPORTANT]
> An agent that may write can change what operators see and what is written to the PLC. Give it access as carefully as access to the editor.

## Turn it on

### 1. Enable writes for the project

![Tick this box on the project's row in the Manager.](images/manager-mcp-toggle.png)

Open the Manager and tick **MCP write** on the project's row. It then reads **MCP write enabled**. Without it, an agent can read the project but not change it.

### 2. Find the project id

It is the text between brackets on the project's row, and part of its address: `/editor/<id>/`. The agent can also list all ids itself.

### 3. Create a token

![The Create token dialog.](images/create-token.png)

1. **Open Settings** in the Manager and click **Create token** at **Tokens**.
2. **Type a name**, such as *AI agent on my laptop*.
3. **Keep Kind on MCP.**
4. **Choose Read or Write.**
5. **Click Create token** and copy what you need: the token, the server URL or the ready-made configuration.

The token is shown **once** and works for every project on this device.

### 4. Point the client at it

Paste the configuration from the dialog into your agent. Most agents use this form:

```json
{
  "mcpServers": {
    "nexthmi": {
      "type": "http",
      "url": "https://hmi.local:8443/mcp/",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

Some call the fields `servers`, `serverUrl` or `httpUrl`. Claude Code takes one command:

```bash
claude mcp add --transport http nexthmi https://hmi.local:8443/mcp/ \
  --header "Authorization: Bearer <token>"
```

| Your device uses | Address |
|---|---|
| HTTP (default) | `http://<device>:8000/mcp/` |
| [HTTPS](https.md) | `https://<device>:8443/mcp/`. The agent must trust the certificate |

On the same machine, use `127.0.0.1` for `<device>`. If a name such as `hmi.local` does not work, use the IP address.

### 5. Try it

Ask, in this order:

1. *"List the pages in project line-a."* Tests the connection, the token and the id.
2. *"What variables does the LinePLC datasource have?"*
3. *"Add a page called Line overview with a heading and a button bound to LinePLC:Motor/Start."* The first change. Watch it appear in the editor.

## Starter prompts

Your agent's prompt menu shows four ready-made tasks:

| Prompt | Does | Asks for |
|---|---|---|
| **Scaffold a new page** | Makes a page from one sentence | `project`, `brief`, `layout` |
| **Build a datasource dashboard** | Shows a datasource's main variables on a page | `project`, `datasource`, `max_widgets` (12) |
| **Seed alarms from a datasource** | Makes alarms for variables that look like faults | `project`, `datasource`, `group_title` |
| **Localize a page's strings** | Makes a page's texts translatable | `project`, `page_id`, `dict_name` |

## What an agent can do

| Read and write | Read only | Never |
|---|---|---|
| Pages, widgets and their properties | Connections. Passwords are hidden | Start, stop, create or delete projects |
| Global events | Components | See passwords of users |
| Variables of a datasource | Users: names and groups | |
| Alarms, but not alarm groups | Widget schemas | |
| Translations | | |
| Icons and images | | |

- **The project need not run.** The agent works on the files; a running project picks the change up at once.
- **Deleting takes two steps:** first a preview, then a confirmation. The agent can do both without asking you, so the **MCP write** box is what really stops it.
- **An uploaded SVG is cleaned:** scripts, links and `<style>` blocks are removed. Ask the agent to use `fill` and `stroke` attributes.

All tools and limits are in the [MCP reference](../dev/reference/mcp.md).

## While an agent is working

- **Operator screens** do not change until you reload them. New alarms do work at once.
- **An editor without unsaved work** shows the changes right away.
- **An editor with unsaved work** shows a banner: reload, or keep working. Your save then writes only the pages you changed. If you both changed the same page, the page list or the translations, your save is refused: reload and do it again.

## Managing tokens

| You want to | Do |
|---|---|
| See all tokens | **Settings › Tokens** |
| Stop one | Click **Revoke** on its row |
| Stop all | Change the device-admin password |

Tokens do not expire by themselves. A lost token cannot be shown again; make a new one.

**From a script**, with the device-admin password:

```bash
curl -X POST http://localhost:8000/api/manager/mcp/pair \
  -H 'Content-Type: application/json' \
  -d '{"password":"<device-admin>","access":"write","name":"Agent runner"}'
```

In PowerShell use `Invoke-RestMethod -Method Post -ContentType 'application/json' -Body '<the same JSON>'`, with the JSON in the command itself, not from a file. `GET /api/manager/mcp-tokens` lists tokens and `DELETE /api/manager/mcp-tokens/<id>` revokes one.

## When it doesn't work

| Message | Do |
|---|---|
| `401` *MCP requires a manager session or a valid MCP bearer token* | Check the `Authorization` header, and whether the token is still listed. Tokens from version 1.0 or 1.1 no longer work: make a new one |
| *MCP token has read-only access* | Make a token with **Write** |
| *MCP writes are disabled for project '…'* | Tick **MCP write** on the project's row |
| Cannot connect at all | With HTTPS on, use port `8443`, and let the agent trust the certificate |
| Refused on `8443` | HTTPS is off. Use port `8000` |
| `404`, `405` or `307` | Use the address with the slash at the end: `/mcp/` |
| The name is not found | Use the IP address. `hmi.local` needs Bonjour on Windows or `avahi` on Linux |
| `404` *Session not found* | It was idle for 30 minutes. Reconnect |
| `429` *Too many failed attempts* | Wrong password five times. Wait a minute |
| `503` *Too many open sessions* | A client opens a new session for every call. Restart it, or wait 30 minutes |
| `422` *Extra inputs are not permitted* | Remove `projectId` from your pairing script; a token now covers all projects |
| The agent does not know your custom widget | Start the project once, or save the widget again |

## Before you enable it

1. **Use it on a network you trust**, or turn on [HTTPS](https.md). Without it the token is readable.
2. **Give the least access that works.** **Read** is enough for questions.
3. **Turn MCP write off again** when the work is done.

Changes are logged under the name the agent gives itself, so that name is no proof.
