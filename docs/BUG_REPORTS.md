# Bug reports and download stats

Both use GitHub, for free.

## Download stats

```bash
node tools/download-stats.cjs
```

It reads GitHub's public release API and lists the downloads of each release's installers and zips. A count is one download of a file, not one person: app updates count too, and one person may download twice. The repository's **Insights → Traffic** page shows visitors and clones for the last 14 days.

## Bug reports

**⋮ → Report a bug** takes a title, a description and up to 3 pictures (3 MB each). The app adds its version and the operating system; the website adds what its bullet below names. Nothing else is sent.

- **In the desktop app**, **Open on GitHub** opens a filled-in issue on the public repository and a folder with the pictures to drag in. The person needs a free GitHub account.
- **On the website**, **Open on GitHub** opens a filled-in issue in a new tab, with Torque's version, the browser and system, and whether a robot is connected over USB or Wi-Fi. Pictures are dragged in there. **Save report** downloads the whole report, for a blocked tab, a description too long for the address, or no GitHub account.
