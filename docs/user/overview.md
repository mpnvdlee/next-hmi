# Overview

NEXT HMI is an open-source HMI/SCADA that runs in the browser. You build operator screens in the editor, connect them to a PLC over OPC-UA, and open them on any panel, desktop or tablet.

## The mental model

![One server sits between the PLC and every screen. Values stream out; writes go back through the same server.](images/diagram-data-flow.svg)

Four ideas explain the rest of this guide:

| Idea | In practice |
|---|---|
| **Runtime and editor together** | One server connects to the PLC, serves the screens and hosts the editor. Panels need only a browser. |
| **A project is a folder** | Pages, datasources, alarms and users are files. Copy the folder, zip it or put it in Git. |
| **Every property can bind** | A colour, a text, a limit: type a fixed value or let it follow a variable, a formula or a condition. |
| **Live by default** | A changed value reaches every open screen at once. |

## How to read this guide

New here? Do [Getting started](getting-started.md) first: 15 minutes, no PLC needed. After that, go to what you need:

| I want to… | Read |
|---|---|
| Install it, or move a project to a panel | [Installing](install.md) · [Managing projects](projects.md) |
| Build screens | [The editor](editor.md) · [Pages](pages.md) · [Widgets](widgets.md) · [Layout](layout.md) · [Actions](actions.md) |
| Connect a PLC | [Connecting to data](datasources.md) · [Binding](subscribing.md) · [Dynamic properties](properties.md) |
| Record and plot values | [Historian & trends](historian.md) |
| Add alarms or recipes | [Alarms & recipes](alarms-recipes.md) |
| Change the look or the language | [Theming](theming.md) · [Translations](translations.md) |
| Decide who may do what | [Users, groups & permissions](users.md) · [Network access](network-access.md) |
| Find out why something does not work | [Diagnostics & troubleshooting](diagnostics.md) |
| Look up a widget | [Widget catalog](catalog.md) |
