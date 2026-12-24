# Licence

NEXT HMI is free and open-source software under **AGPL-3.0**. If you run it in your own plant, you owe nothing. The binding text is in [LICENSING.md](../../LICENSING.md) and [LICENSE](../../LICENSE).

## What you get, free

The whole product: editor, historian, alarms, recipes, users, transfer and the custom-widget SDK. The open-source build has **no licence key, no limits and no licence check**. It makes one outgoing connection, a usage report you can [turn off](install.md#usage-reporting).

> [!NOTE]
> Does your Manager ask for a licence key? Then you run the separate **enterprise build**. See its own **Licensing** page.

## Does the AGPL ask anything of me?

Only when a build **leaves your organisation**, or when you offer a **changed** build over a network.

| You | You must |
|---|---|
| Run it in your plant, at any size | Do nothing |
| Build projects, widgets and themes | Do nothing |
| Give the official zip to a colleague | Do nothing |
| Ship the official build in your machines | Pass on the licence and give the source of that release, *or* buy a commercial licence |
| Ship a changed build in your machines | Give the source with your changes, *or* buy a commercial licence |
| Host a changed build as a service | The same, for your users (AGPL §13) |

The AGPL never asks for money. A commercial licence is the alternative to sharing source.

## Your project content is yours

The AGPL covers the platform, not what you make with it:

- pages, layouts, themes and translations
- datasources, alarms, recipes and users
- **custom widgets** in `custom-widgets/`

You may keep it private, sell it, or license it as you like. That is written down in [LICENSE-EXCEPTION.md](../../LICENSE-EXCEPTION.md). A widget that uses the documented SDK is not a derivative of NEXT HMI.

## The attribution notice

The operator screens start with the product logo and the AGPL notice, for at least two seconds. In the open-source build you cannot change this.

For your own logo you need a commercial licence. You then get the **enterprise build**, with a **Boot logo** setting (`shell.bootLogo`) and without the notice. The open-source build ignores that setting.

The enterprise build needs a key per installation, bound to the machine. You paste it once. It does not expire, a new one after a hardware change is free, and it is checked only when a project starts.<!-- ee-only --> See [Licensing](../../enterprise/docs/user/licensing.md).<!-- /ee-only -->

## When you'd want a commercial licence

| You want to | Because |
|---|---|
| **Ship or host a changed build** without sharing source | Priced per installation, once. Screens in a browser are not counted |
| **Show your own logo** at start | Same licence and price |
| **Use a signed build** | The public downloads are not signed |
| **Hire someone** for commissioning, migration or widgets | Work goes per assignment, also for AGPL users. It is not part of the licence, and there are no support packages |

How to buy: [COMMERCIAL.md](../../COMMERCIAL.md).

## Bundled third-party components

Two parts are LGPL: **asyncua** (OPC-UA) and **zeroconf** (finding devices). Both are unchanged and sit in the `lgpl/` folder, so you can replace them. The full list is in [NOTICE](../../NOTICE).
