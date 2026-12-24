# Docker

Run NEXT HMI on a server. Your projects and passwords stay when you upgrade.

## From the registry

1. **Start it:**

```bash
docker run -d --name nexthmi -p 8000:8000 -p 8443:8443 \
  -v nexthmi-data:/data ghcr.io/mpnvdlee/next-hmi:latest
```

2. **Read the setup code** with `docker logs nexthmi`.
3. **Open** <http://localhost:8000>, type the code and choose a password.

The image runs on `amd64` and `arm64`. Use a version tag such as `:1.0.1` instead of `:latest` to stay on one release.

## As a file download, without a registry

For a server without internet access.

1. **Download** `nexthmi-community-docker-linux-x64-<version>.zip` (or `arm64`) from the release page.
2. **Copy it** to the server and unzip it.
3. **Run it:**

```bash
./install.sh
```

Data goes into `./project-data`, and the container starts again with the server. `README.txt` explains stopping, logs and updating.

## From a clone of the repo

```bash
docker compose up -d
```

This builds the image and stores data in `./project-data`.

## Upgrading

| You installed from | Do |
|---|---|
| The registry | `docker pull ghcr.io/mpnvdlee/next-hmi:latest`, remove the container and run `docker run` again |
| A file download | Unzip the new installer and run its `./install.sh` in the folder with your `project-data/` |
| A clone | `git pull`, then `docker compose up -d --build` |

Your data stays. A project made with a *newer* version does not open in an older one.

## Starting over

Delete `./project-data/`, or use a new volume. You get an empty list and choose a new password.

## The user inside the container

The app runs as user `nexthmi`, uid and gid `10001`. The container starts as root only to make that user the owner of `/data`.

A folder you mount elsewhere must be writable for that user, and a certificate readable:

```bash
sudo chown -R 10001:10001 /path/on/the/host
```

To avoid root completely, use `docker run --user 10001:10001 …`. `/data` must then already be writable; a new named volume is. The enterprise build runs as root, because its licence check reads a hardware id only root can see.

**Not visible to other devices?** Finding devices needs host networking. Without it, type the address by hand.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `NEXTHMI_DATA_DIR` | `/data` in the image | The [runtime home](install.md#runtime-home) |
| `NEXTHMI_HOST` | every interface | Address to listen on. `127.0.0.1` answers this machine only. Avoid `0.0.0.0`: it is IPv4 only and can refuse `localhost` |
| `NEXTHMI_PORT` · `NEXTHMI_HTTPS_PORT` | `8000` · `8443` | The [ports](https.md#ports). Also `--port` and `--https-port` |
| `NEXTHMI_SSL_CERTFILE` · `NEXTHMI_SSL_KEYFILE` | unset | [Your own certificate](https.md#built-in-tls-from-the-environment) |
| `NEXTHMI_FORWARDED_ALLOW_IPS` | `127.0.0.1` | Proxies to trust, see [Behind a proxy](https.md#behind-a-terminating-proxy) |
| `NEXTHMI_TELEMETRY` | `on` | `off` stops [usage reporting](install.md#usage-reporting) |
| `NEXTHMI_MAX_PROJECT_ZIP_MB` | `500` | Largest project zip |
| `NEXTHMI_VALIDATION_SWEEP` | `on` | `off` skips the page check at start |
| `NEXTHMI_WIDGET_BUILD_DIR` | `<runtime_home>/.widget-build` | Compiled custom widgets |
| `NEXTHMI_FRONTEND_DIST` | `/app/frontend/dist` | The compiled web app |
| `WATCHFILES_FORCE_POLLING` | `1` in the image | Needed to see changes in mounted project folders |
| `ESBUILD_BINARY_PATH` | `/usr/local/bin/esbuild` | Compiler for custom widgets |
