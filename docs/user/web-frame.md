# Web Frame

Show another site on your screen, for example a camera or a supplier portal.

1. **Add a Web Frame** and type the **URL**, for example of a camera or a supplier portal.
2. **Leave the sandbox on**, and allow only what the page needs.

The frame and the page can also exchange messages:

| Setting | What it does |
|---|---|
| **Outbound variable** | Sends each new value to the page |
| **Outbound target origin** | Who may receive it. Empty means the site of the URL, which is usually right. Without a site, such as a relative path or a `data:` URL, nothing is sent |
| **Allowed inbound origins** | Sites whose messages you accept, separated by commas. `*` and `null` are ignored |
| **Inbound variable** · **On Message** | Receives each accepted message, and runs actions on it |

To accept messages from a sandboxed page, turn on **Allow scripts** and **Allow same-origin**, and list its site.

> [!WARNING]
> List only sites you trust: they can write your inbound variable. With the sandbox off and a URL that comes from a variable, whoever controls that variable decides what the panel shows. The panel warns you and offers **Turn on sandbox**.

> [!IMPORTANT]
> **Coming from an older version?** A fixed URL with its site listed keeps working. An empty or `*` **target origin** now means the site of the URL. With `*` or `null` as **inbound origin**, messages are ignored until you list sites. The [warnings pill](diagnostics.md#the-warnings-pill) reports each case.
