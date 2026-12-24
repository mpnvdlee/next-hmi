# NEXT HMI documentation

Build operator screens in your browser and connect them to your PLC. New here?
Start with [Getting started](getting-started.md): a working screen in about 15 minutes, no PLC needed.

## Get started

| Page | What it covers |
|---|---|
| [Overview](overview.md) | How NEXT HMI fits together, and which page to read for what |
| [Getting started](getting-started.md) | Install it, make a project and build your first screen, step by step |
| [Installing and running](install.md) | Portable zip, upgrading and where files are kept. Subpages: [Docker](docker.md) · [HTTPS](https.md) |
| [Managing projects](projects.md) | Create, start, export, import and transfer projects |
| [Files & assets](files.md) | Add images, icons, videos and libraries |
| [Licence](licence.md) | What the AGPL asks of you, and when you need a commercial licence |

## The editor

| Page | What it covers |
|---|---|
| [The editor workspace](editor.md) | The areas of the editor, saving, shortcuts and test mode |
| [Pages & navigation](pages.md) | Pages, dialogs, page groups, inputs and menus |
| [Adding & arranging widgets](widgets.md) | Place widgets and set their properties. Subpages: [Process Flow](process-flow.md) · [SVG View](svg-view.md) · [Web Frame](web-frame.md) |
| [Layout & responsive design](layout.md) | Containers, sizes, header and sidebars, one screen for every size |
| [Actions & events](actions.md) | Make a button do something. Subpages: [All actions](action-list.md) · [When an action fails](action-results.md) · [Global & page events](events.md) |

## Data

| Page | What it covers |
|---|---|
| [Connecting to data](datasources.md) | Connect a PLC over OPC-UA, or work without one |
| [Binding & subscribing](subscribing.md) | Show a live value, write it back, and what the coloured marks mean |
| [Dynamic properties](properties.md) | Let any property follow a source. Subpages: [Conditions & formulas](conditions-formulas.md) · [Components](components.md) · [Lists & tables](lists-tables.md) |
| [Historian & trends](historian.md) | Record variables and plot them |

## Widgets & styling

| Page | What it covers |
|---|---|
| [Built-in widget catalog](catalog.md) | Every widget and its properties |
| [Theming](theming.md) | Colours, fonts and spacing in one place |
| [Translations & languages](translations.md) | Show your screens in more languages |
| [Alarms & recipes](alarms-recipes.md) | Define alarms, build recipes and show them to the operator |
| [Building your own widgets](custom-widgets.md) | Write a widget in TypeScript |

## Operations

| Page | What it covers |
|---|---|
| [Users, groups & permissions](users.md) | Accounts, sign-in screens, and who may see or change what |
| [What is reachable without a password](network-access.md) | What is open on the network, and where to put the device |
| [Diagnostics & troubleshooting](diagnostics.md) | Find the cause by symptom |
| [AI agents over MCP](mcp.md) | Let an AI assistant work on your project |
| [Connecting other systems (API v1)](api.md) | Read data and manage users from a MES, BI or HR system |
| [Shipping it on a machine](shipping.md) | A checklist for machine builders |

## Project

| Page | What it covers |
|---|---|
| [Changelog](../../CHANGELOG.md) | What shipped in each release |
| [Security Policy](../../.github/SECURITY.md) | Supported versions, and how to report a vulnerability |

## Licensing

| Page | What it covers |
|---|---|
| [Commercial licensing](../../COMMERCIAL.md) | When you need it, and what it grants beyond AGPL |
| [License](../../LICENSING.md) | The project's licence file as shipped |
| [License (AGPL full text)](../../LICENSE) | The AGPL-3.0-or-later full text |
| [Project-content exception](../../LICENSE-EXCEPTION.md) | Why your project content isn't AGPL-covered |
| [Notice](../../NOTICE) | Third-party attributions |

<!-- ee-only -->
## Enterprise

| Page | What it covers |
|---|---|
| [Licensing](../../enterprise/docs/user/licensing.md) | Activating an enterprise build with a license key, and what add-on modules ride on top of it |
| [Audit records](../../enterprise/docs/user/audit-trail.md) | The append-only, attributed record of operator actions — an add-on module |
<!-- /ee-only -->

Working on NEXT HMI itself rather than building with it? The architecture and
API reference is in [docs/dev](../dev/INDEX.md).
