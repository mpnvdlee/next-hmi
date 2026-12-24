# What is reachable without a password

The operator screens need no password; everything else does. So your network decides who can operate the machine.

![Keep the device on the machine network, behind a firewall or VPN.](images/diagram-network.svg)

## In short

- **Anyone who can reach the device can operate it:** see values, write writable variables, load recipes, acknowledge alarms. Signing in changes what the screen shows and whose name is recorded, not what the server accepts.
- **The Manager, the editor, settings, tokens, the API and MCP need a password or token.**

## When it matters

| The device is on | Do |
|---|---|
| A separate machine network | Nothing. This is what it is made for |
| A plant or office network with other PCs or Wi-Fi | Give it [its own network segment](#network-advice). Every PC can write setpoints otherwise |
| The public internet | **Never.** Use a VPN |

## Network advice

1. **Give the HMI its own segment** (VLAN). Let the firewall pass only the panels and engineering PCs, on port `8000`, and `8443` with HTTPS.
2. **Turn on [HTTPS](https.md)** on a network you do not control. Without it, passwords and tokens are readable.
3. **Use a VPN** for access from outside.
4. **Make variables read-only** in the datasource if no screen writes them.
5. **Consider [Require sign-in](users.md#what-the-server-enforces)**, so changes need a signed-in user.

Behind a reverse proxy? Follow [these steps](https.md#behind-a-terminating-proxy), or the device refuses all changes. The full threat model is in the [developer guide](../dev/operations/deploy.md#network-placement-and-threat-model).

## Open to anyone who can reach the device

### A running project's screens

Everything under `/runtime/<project>/`:

| What | Someone can |
|---|---|
| **Variables** | See all enabled ones, and write the writable ones |
| **Recipes** | See, load and overwrite them |
| **Alarms** | Acknowledge them, and read the history with names |
| **Historian** | Read everything that is recorded |
| **Pages, dialogs, themes, texts** | Read the full design |
| **Files** in `assets`, `custom-widgets` and `external-libraries` | Download them. Keep no secrets there |
| **Users** | See usernames and group names, not who is in which group. Try to sign in. A signed-in user can change their own password; a user admin can also [manage accounts](users.md#manage-users-from-the-runtime) |
| **HTTP sources** | Let the device send any `GET` or `POST` to the servers your project names or [lists](properties.md#which-servers-a-url-can-reach). List only servers you would open to the panel |
| **Device info** | See their own address, host name and network-card address |

With **Require sign-in** on, writing variables, recipes, acknowledging and `POST` need a signed-in user. Reading stays open.

A locked button stops a person at the panel, not a script on the network. There is no list per variable of who may write.

**Named panels:** when another system [signs someone in on a panel name](api.md#panels-sign-users-in-and-out), every screen opened with that name gets the sign-in. The name proves nothing. User admins can therefore not be signed in this way.

### The manager

Without a password, someone can:

- open the sign-in page, the guide at `/help` and the health check at `/api/health`
- open the default project's screens, if there is one
- see whether a password has been set, and that the device exists: it announces itself on the network
- try the password. Five wrong ones lock that address for a minute; a hundred in a minute from everywhere lock everyone for a minute

> [!IMPORTANT]
> **On a new device, the first person with the setup code sets the password.** The code is in the terminal and the log. Set the password [right after the first start](install.md#installing).

## What needs a credential

| Credential | Opens |
|---|---|
| **Device-admin password** in the Manager | The Manager, all editors, settings, tokens, and [MCP](mcp.md) from that browser |
| **Device-admin password** over HTTP Basic | The whole [API](api.md) |
| **API token** | The API, for the scopes you ticked |
| **MCP token** | MCP, to read, or to read and write. Writes also need **MCP write enabled** on the project |
| **Peer token** | [Transfers](projects.md#push--pull-between-devices) between two paired devices. Ends after 90 days without use |
| **A project user's password** | Signing in on that project's screens. Never the editor or the API |

All tokens are listed under **Settings › Tokens**, where you can revoke them.

**How long a sign-in lasts:** 24 hours, or until you sign out. **Settings › Security › Sign out everywhere** and turning on HTTPS end all of them; tokens keep working. Changing the password ends all sign-ins but yours, *and* all tokens. A new password has at least 8 characters.

## Showing NEXT HMI inside another site

By default no other site can show NEXT HMI in a frame. To allow your own portal:

1. **Open Settings › Sites that may embed NEXT HMI** in the Manager.
2. **Add the portal's address**, such as `https://portal.example.com` or `http://10.0.0.20:8080`. No path and no wildcard.
3. **Reload the portal.**

This works for the operator screens (`/runtime/<project>/`). The Manager and the editor cannot stay signed in inside a frame. You can list 32 sites.

> [!WARNING]
> List only sites you control. A listed site can put a disguised page over any of your screens.

## What protects the open part

| Protection | What it does |
|---|---|
| **Other websites are refused** | A web page from elsewhere cannot connect to the screens, send changes or frame them |
| **Projects listen only inside the device** | Other programs on it cannot reach a project directly |
| **Files run no script** | An HTML or SVG in the project folder opens as a plain document. Custom widgets and libraries do run: that is their purpose |
| **Sign-ins are limited** | Per username and per address |
| **Requests are limited to 1 MB** | A flood of data cannot fill the memory |
| **500 open screens per project** | One more has to wait. The editor always gets in |

These stop *websites*, not *scripts*: a program on the network has the same reach as a panel. A website that points its own name at the device (DNS rebinding) also gets past the first check, but reaches only the open part, never your sign-in or the setup code.
