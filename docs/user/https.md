# HTTPS

Without HTTPS, passwords and project data cross the network readable. The Manager warns you when you open it that way.

## From the manager UI

![Settings, HTTPS: switch the protocol, then choose a certificate.](images/https-section.png)

1. **Open Settings → HTTPS** in the Manager.
2. **Click HTTPS** and confirm. The Manager restarts, projects resume, and the page opens again on port 8443.
3. **Accept the browser's warning**, once per browser.
4. **Sign in again.** Everyone has to.

**To avoid the warning**, install the generated certificate on the panel as a trusted root. It is only valid for this device's own names and addresses, so that is safe. A certificate from an older version lacks that limit: click **Regenerate** first.

**With your own certificate:** turn on HTTPS first, then choose **My own certificate** and upload a PEM certificate and an unencrypted PEM key. Uploading over HTTP would show the key to the network.

**The address changed?** Then the warning returns. Click **Regenerate**, or give the device a fixed address.

## Ports

| Setting | Port `8000` | Port `8443` |
| --- | --- | --- |
| HTTPS off (default) | The app | Not used |
| HTTPS on | Sends browsers to 8443 | The app |

Old links keep working, but most MCP clients do not follow the redirect: [change their address](mcp.md) yourself. A certificate set through `NEXTHMI_SSL_*` uses port 8000 only.

## What plain HTTP costs the browser

Browsers block the clipboard on a page that is neither HTTPS nor `localhost`. **Copy and Paste in the editor then do not work.** Everything else does.

What counts is the address in the browser: `http://localhost:8000` is fine, `http://192.168.1.10:8000` is not, even for the same server.

## Built-in TLS from the environment

Use this when your deployment manages certificates. It overrides the setting in the Manager.

```bash
export NEXTHMI_SSL_CERTFILE=/etc/nexthmi/tls/fullchain.pem
export NEXTHMI_SSL_KEYFILE=/etc/nexthmi/tls/privkey.pem
./nexthmi
```

Set both, as PEM files with the leaf certificate first. For an encrypted key, add `NEXTHMI_SSL_KEYFILE_PASSWORD`. In Docker, mount the folder read-only and make it readable for [uid 10001](docker.md#the-user-inside-the-container).

Renewal is not automatic: restart after you replace the files. Upload an uploaded certificate again.

## Behind a terminating proxy

If you already have Caddy, nginx or Traefik, let it handle HTTPS.

1. **Set `NEXTHMI_HOST=127.0.0.1`**, so only the proxy can reach NEXT HMI. Leave `NEXTHMI_SSL_*` empty.
2. **Pass on `X-Forwarded-Proto` and the original `Host`.** Caddy and Traefik do. In nginx add `proxy_set_header Host $http_host;`. Not `$host`: it drops the port.
3. **Is the proxy on another machine?** Put its address in `NEXTHMI_FORWARDED_ALLOW_IPS`. Never use `*` on a network you do not trust: anyone could then fake their address.

Without the right `Host`, every change and live connection is refused. Leave the `Content-Security-Policy` and `X-Frame-Options` headers alone; to show NEXT HMI in another site, see [Network access](network-access.md#showing-next-hmi-inside-another-site).

On port 443 the device tells browsers to use only HTTPS for its host name for the next hour. In that hour, other plain-HTTP services on the same name, and the device itself if you switch back, may not open.

## Peer transfer over HTTPS

Sending a project to another device: see the steps in [Managing projects](projects.md#push--pull-between-devices). How it is protected:

- **You compare the certificate first.** No password is sent before you confirm the fingerprint.
- **The certificate is remembered.** If it changes later, the transfer stops with **Certificate changed: pairing stopped**. After a real renewal, click **Forget pinned certificate and verify again** and compare again.
- **Never back to HTTP.** A device once reached over HTTPS is never contacted over HTTP again.
- **Remember this device** stores a key, so the next transfer needs no password. It ends after 90 days without use, when someone clicks **Revoke** under **Settings › Tokens** on the other device, or when its password changes. The dialog then offers **Pair again**.

| Message | Do |
|---|---|
| **Pairing needs HTTPS on the other device** | Turn on HTTPS there and try again. On a closed network, **Isolated network without HTTPS?** lets you go on; the password then travels unencrypted |
| ***This device has the same identity as the one you are pairing with*** | The disk was cloned. Delete `.peer-identity.json` in the copy's runtime home and restart it |

Pins can also be managed over the API: `GET /api/manager/peers/trust` lists them, and this removes one:

```bash
curl -X DELETE "https://<manager>/api/manager/peers/trust?host=<peer>&port=8000"
```

Only private addresses are accepted. A second instance on the same machine needs `NEXTHMI_ALLOW_LOOPBACK_PEERS=1`.

## What TLS covers

One certificate covers the Manager, every project's screens and every editor. Turning HTTPS on ends all sign-ins made over HTTP.
