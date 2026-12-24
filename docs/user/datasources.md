# Connecting to data

A **datasource** is a named connection with a list of variables: a PLC over OPC-UA, or a static one you fill in yourself while you design.

![The Datasources area: connections on the left, their variables with live values beside them.](images/datasources-area.png)

| You have | Do this |
|---|---|
| A PLC with an OPC-UA server | [Connect with the wizard](#connect-to-a-plc-with-the-opc-ua-wizard) |
| No PLC yet | [Use a static datasource](#design-offline-with-a-static-datasource) |

## Connect to a PLC with the OPC-UA wizard

![Step 1: the address and a name.](images/opcua-wizard.png)

1. **Click `+` on the Datasources row** and choose **OPC-UA Client**.
2. **Find the server.** Click **Discover** and pick an endpoint; the most secure one is already selected. Or click **Enter URL manually instead** and type an address such as `opc.tcp://192.168.1.10:4840`.
3. **Name it**, for example `LinePLC`. The name is the start of every variable: `LinePLC:Motor1/Speed`. Click **Next**.
4. **Choose the sign-in:** **Anonymous** or **Username & password**. A secured endpoint also asks for a [certificate](#secure-the-connection-with-certificates) here. Click **Next**.
5. **Leave Background sync on Yes** for most PLCs. It keeps all enabled variables up to date, also for pages that are not open, so values are there when you navigate.
6. **Click Test connection**, then **Create connection**.
7. **Click Browse variables** and [enable the ones you need](#browse-the-address-space-into-a-tree).

![Step 3: background sync, a connection test, and Create connection.](images/opcua-sync.png)

> [!NOTE]
> With a secured endpoint *and* a username, the test stops at *The server certificate is not trusted yet*. That is normal: create the connection, then [trust the certificate](#trust-the-server-certificate).

**Create empty instead** makes a connection without the wizard. You fill in its settings on the right.

## Secure the connection with certificates

Any **Security Policy** other than **No Security** needs a client certificate: the identity your HMI shows to the PLC. You can set it in the wizard or later under **Settings**.

![Generate a certificate: a file name, a common name and a number of days.](images/certificate-generate.png)

1. **Click Generate certificate…** and fill in the dialog. It is valid for ten years by default.
2. **Connect once.** Most servers refuse and put your certificate in a *rejected* folder.
3. **Trust it on the PLC** by moving it to the trusted list there.
4. **Connect again.**

**Have one already?** Upload it at **Client Certificate**, **Client Private Key** and, if the key is encrypted, fill in **Private Key Password**.

**Check it** with **Certificate info**: subject, fingerprint, dates and a status. It warns from 90 days before it expires.

**Renew it** by generating again with the same **File name**, then trust it on the PLC again. Do the same if a PLC answers *BadCertificateUseNotAllowed* to a certificate made by version 1.3.1 or older.

NEXT HMI makes a self-signed RSA-2048 pair in the project's `certs/` folder: `<name>-cert.der` and `<name>-key.pem`.

## Trust the server certificate

NEXT HMI also checks the PLC. On the first secured connection the panel shows a **Server certificate** card, and the tree shows **Not trusted**.

1. **Compare the SHA-256 fingerprint** on the card with the one in the PLC's own OPC-UA settings. Every character must match.
2. **Click Trust certificate.** NEXT HMI stores it and connects.

Uploading the PLC's certificate as **Server Certificate** does the same. **Not now** changes nothing.

| Situation | What happens |
|---|---|
| Not trusted, with a username | It does not connect. Your password is never sent to an unknown machine |
| Not trusted, anonymous | It connects, but cannot tell the PLC from an impostor |
| The certificate changed | It stops, and the card turns red. The PLC was reset or renewed, or someone is in between. Check the fingerprint again before you trust it |
| Username with **No Security** | You get a warning: the password may be readable on the network |
| After an update, or in an imported project | A secured connection may ask once more. Certificates are not part of an export |

A saved password never goes back to the browser. The field shows *Unchanged*; type a new one to replace it.

## Connect, disconnect, and see why it failed

![The connection's panel: its state, the Disconnect button and the security settings.](images/datasource-connection.png)

1. **Select the datasource.** The header shows **Connected** or **Disconnected**.
2. **Read the reason below it** when connecting failed: a refused certificate, a wrong password, an unreachable host.
3. **Fix it and click Connect.**

**Disconnect** keeps the connection down until you click **Connect** again. No data on a screen? Start here, then see [Diagnostics](diagnostics.md).

**Practise without a PLC.** An **OPC-UA Test Server** datasource runs a small OPC-UA server on this computer. Start and stop it in its panel, and connect to the address at **Listening on**. **Security Endpoints** decides which policies it offers; sign-in is anonymous.

> [!WARNING]
> **Reachable from the network** lets every device on the network read the test server and change its writable values. Use it only on an isolated network.

## Design offline with a static datasource

![A static datasource with two variables.](images/datasource-variables.png)

1. **Click `+` on the Datasources row**, choose **Static Variables** and name it.
2. **Right-click in the table** and pick **Variable**, **Folder**, **Array** or **Array Struct**.
3. **Set the name, type and access** in the row. **RW** means the HMI may write it.
4. **Click Save**, then **⚡ Live** to see the values.

Bindings, writes and actions work the same as with a PLC. Give it the name and paths of the real connection, and your pages need no change later.

> [!NOTE]
> **Values are not saved.** They start at `0`, `false`, empty text, or 1970 for a date, and go back to that after a restart. To fill in start values, write them from the [onHmiLoaded event](events.md#global-events).

## Browse the address space into a tree

1. **Select the datasource and click Browse PLC.**
2. **Tick the variables your screens need.** New ones start disabled. A disabled variable is never read or written, and you cannot bind it.
3. **Save.**

**Browse again after a PLC change.** You get a list of what was added, changed or removed, and accept what you want.

Browsing starts at the *Objects* folder. Set **Browse Root Node** to start somewhere else. The server's own `Server` object is skipped; to use something like `ServerStatus/CurrentTime`, set the root to `i=2253`.

| In the tree | What it is | You can bind |
|---|---|---|
| **Scalar** | One value | the value |
| **Array** | A list of values | the list, or one element |
| **Struct** | A named group of values | the group, or one member |
| **Struct array** | A list of groups | the list, or one group |
| **Folder** | Only a folder | nothing |

The many OPC-UA types become nine simple ones: `Boolean`, `Integer`, `Byte`, `Float`, `String`, `DateTime`, `Date`, `Time` and `Duration`. A variable fits only a field of [its own type](properties.md#coercion-in-short).

Two values look different from your PLC tool:

- **DateTime is in UTC**, for example `2026-01-02T03:04:05.678Z`, whatever the panel's time zone.
- **Very large integers** (above 9,007,199,254,740,991) arrive as text with every digit. A number field rounds them. Write them as text too.

**Next:** [bind them to a screen](subscribing.md).
