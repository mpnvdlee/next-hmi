# Shipping it on a machine

A checklist for machine builders who deliver NEXT HMI to a customer. Running it in your own plant? Then you need none of this.

## 1. Decide which build ships

| You ship | Build | What you must do |
|---|---|---|
| The official build, unchanged | Open-source | Pass on the licence and give your customer the source of that release. [Details](licence.md#does-the-agpl-ask-anything-of-me) |
| A build you changed | Open-source | Give your customer the source, with your changes |
| Your own logo at start, a signed build, or no source obligation | Enterprise | One licence per installation, once. See [COMMERCIAL.md](../../COMMERCIAL.md) |

Your pages, themes, translations and custom widgets [are always yours](licence.md#your-project-content-is-yours).

## 2. Pick hardware with a stable identity

*Enterprise only.* The licence key belongs to one machine. A panel PC is simplest. In Docker, use a Linux host with its own network and machine-id. For a virtual machine, set a fixed MAC address and activate it after cloning.<!-- ee-only --> See [In Docker or a virtual machine](../../enterprise/docs/user/licensing.md#in-docker-or-a-virtual-machine).<!-- /ee-only -->

## 3. Activate on the commissioning bench

*Enterprise only.*

1. **Start the build** and press **Copy Device ID**.
2. **Send it** to licensing@next-hmi.com.
3. **Paste the key** you get back.

The key is checked when a project starts, never while screens are running. A new key after a hardware failure is free.<!-- ee-only --> See [Licensing](../../enterprise/docs/user/licensing.md).<!-- /ee-only -->

## 4. Lock it down

1. **Set the device-admin password** before the machine is on your customer's network. Give it only to engineers.
2. **Put the panel on its own network** behind a firewall. Anyone who can reach it can open and operate the screens. See [Network advice](network-access.md#network-advice).
3. **Turn on [HTTPS](https.md)** if you do not control the network.
4. **Turn off usage reporting** with `NEXTHMI_TELEMETRY=off` if no outgoing connections are allowed. [What it sends](install.md#usage-reporting)
5. **Make it start with the machine.** Docker does this for you; the portable build needs [a small setup](install.md#start-it-with-the-computer).

## 5. Hand it over

1. **Export the project** in the Manager and keep a copy.
2. **Leave the licence files in place:** `LICENSE`, `NOTICE` and the `lgpl/` folder.
