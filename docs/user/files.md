# Files & assets

Images, icons, videos and libraries are files you put in the project folder. The editor finds them there.

## Add an image, an icon or a video

1. **Copy the file** into the right folder of your project:

| File | Folder | Formats |
|---|---|---|
| Icon | `assets/icons/` | `.svg` |
| Image | `assets/images/` | `.png` `.webp` `.jpg` `.jpeg` `.gif` `.svg` |
| Video | `assets/videos/` | `.mp4` `.webm` `.m4v` `.mov` |

2. **Reload the editor** in your browser.
3. **Select the widget**, click the `✎` on its icon, image or video field, and pick the file.

Subfolders are fine, for example `assets/images/logos/`. Find the project's folder on its row in the Manager.

> [!TIP]
> **You may not need a file.** Type a name such as `gear` or `play` in an icon field to use a built-in [Phosphor](https://phosphoricons.com) icon.

- **Icons take the widget's colour.** All colours in the SVG are replaced; `fill="none"` stays, so outlines stay outlines.
- **Where there is no picker**, use the address: `assets/images/logo.svg` is at `/assets/images/logo.svg`.
- **An [AI agent](mcp.md)** can upload icons and images up to 5 MB, but no videos. It cannot delete a file a page still uses.

## Where each kind of file lives

| Folder | Holds | You use it in |
|---|---|---|
| `assets/` | Icons, images, videos | The pickers |
| `custom-widgets/<Name>/` | `index.tsx`, and `style.css` if you like | **Add Widget**, see [custom widgets](custom-widgets.md) |
| `external-libraries/<name>/` | A JavaScript library | An `import` in a custom widget |
| `certs/` | OPC-UA certificates | The datasource's security settings |

## Video files

**Use H.264 in an MP4.** It plays on every browser and panel.

1. **Convert** if needed:

```bash
ffmpeg -i in.mov -c:v libx264 -preset slow -crf 23 -c:a aac -movflags +faststart out.mp4
```

2. **Copy it** to `assets/videos/`.
3. **Add a [Video](catalog.md#video) widget** and pick it as **Video asset**. You can also type a URL.

Live streams (`.m3u8`, RTSP) and `.mkv` do not play. A `.mov` often fails in Firefox.

### H.265 (HEVC) only plays where the hardware does

H.265 files are smaller, but only Safari always plays them:

| Browser | Plays H.265 |
|---|---|
| Safari | Always |
| Chrome 107+ · Edge 107+ | Only with a hardware decoder |
| Firefox 134+ (Windows), 136+ (macOS), 137+ (Linux, Android) | Only with a hardware decoder; on Linux also an ffmpeg with HEVC |
| Chromium on a Linux panel | Often not |

If you still want it:

1. **Tag it as `hvc1`**, or Apple devices refuse it. This does not touch the quality:

```bash
ffmpeg -i in.mp4 -c copy -tag:v hvc1 out.mp4
```

2. **Make an H.264 copy** with the command above.
3. **Set the H.265 file as Video asset and the H.264 one as Fallback video asset.** The browser plays the first one it can.
4. **Set the Codec of both.** Use **Codec string override** for a file the preset does not match, such as 4K.

**It does not play?** Leave **Show diagnostics** on: the widget shows each file and why the browser refused it. **Software decode** means it plays, but on the processor, which can be heavy for a panel PC. You see that hint only when **Codec** is not **Auto**. An error halfway through a video runs **On Error** instead.

## Add a third-party library

For [custom widgets](custom-widgets.md) only.

1. **Get the ESM build** of the library.
2. **Put it in a folder with its own name:**

```
<project>/external-libraries/uplot/uplot.js       →  import uPlot from 'uplot'
<project>/external-libraries/uplot/uplot.css      →  import 'uplot/uplot.css'
<project>/external-libraries/three/three.js       →  import * as THREE from 'three'
```

3. **Restart the project**, and import it in your widget.

A single file `external-libraries/<name>.js` works too. For a different import name, add an `external-modules.json` to the project: see the [reference](../dev/reference/custom-widgets.md#using-external-libraries). Libraries are code, so importing the project [asks for trust](projects.md#download--upload-a-project).

## What travels, and what doesn't

In an export or transfer:

| Goes along | Stays behind |
|---|---|
| Pages, assets, custom widgets, libraries | Compiled widgets: built again on the other side |
| The historian's settings | Recorded samples |
| Users, alarms, recipes, themes and texts | Certificates and keys, backups, and linked files (symlinks) |

See [Managing projects](projects.md#download--upload-a-project).

## Editing project files by hand

You can edit project files in a text editor. To avoid losing work:

1. **Close the editor** first. Its next save overwrites the whole file.
2. **Edit the file.**
3. **Restart the project.** The server remembers what it read before.

Custom widgets are different: they compile as soon as you save them.
