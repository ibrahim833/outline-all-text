// Builds the release in dist/:
//   OutlineAllText.zxp                signed extension (signed mode only)
//   OutlineAllText-macOS.pkg          installs for all users
//   OutlineAllText-macOS.zip          the .pkg (+ .zxp) + Uninstall.command + read-me
//   OutlineAllText-Windows.zip        outline-all-text/ (+ .zxp) + Install.cmd + Uninstall.cmd + read-me
//
//   node tools/package.mjs              # signed if the variables below are set, else unsigned
//   node tools/package.mjs --unsigned   # force unsigned
//
// Runs on macOS (pkgbuild, productbuild, zip). To sign, use Adobe's ZXPSignCmd and your own certificate:
//   ZXPSIGN=/path/to/ZXPSignCmd  ZXP_CERT=/path/to/cert.p12  ZXP_PASSFILE=/path/to/password.txt
// Keep the certificate and its password outside this repository.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const BUILD = path.join(DIST, 'build');
const manifest = fs.readFileSync(path.join(ROOT, 'CSXS', 'manifest.xml'), 'utf8');
const VERSION = manifest.match(/ExtensionBundleVersion="([^"]+)"/)[1];
const ID = manifest.match(/ExtensionBundleId="([^"]+)"/)[1];
const NAME = 'OutlineAllText';      // no version in the file names (the manifest keeps it for updates)
const TSA = 'http://timestamp.digicert.com';
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', ...opts });
const crlf = (s) => s.replace(/\r?\n/g, '\r\n');

const ZXPSIGN = process.env.ZXPSIGN || '', P12 = process.env.ZXP_CERT || '', PASSFILE = process.env.ZXP_PASSFILE || '';
const SIGNED = !process.argv.includes('--unsigned') && [ZXPSIGN, P12, PASSFILE].every((f) => f && fs.existsSync(f));

// Every script must parse before anything ships: one broken line in host/index.jsx stops
// Illustrator loading the whole host side, with no error shown.
{
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oat-check-'));
    const files = [path.join(ROOT, 'host', 'index.jsx')].concat(fs.readdirSync(path.join(ROOT, 'client', 'js')).filter((f) => f.endsWith('.js')).map((f) => path.join(ROOT, 'client', 'js', f)));
    for (const f of files) {
        const copy = path.join(tmp, path.basename(f).replace(/\.jsx$/, '.js'));
        fs.copyFileSync(f, copy);
        try { execFileSync(process.execPath, ['--check', copy], { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) {
            console.error(`Syntax error in ${path.relative(ROOT, f)}:\n${String(e.stderr || e.message)}`);
            process.exit(1);
        }
    }
    fs.rmSync(tmp, { recursive: true, force: true });
}
// package.json, the manifest and the host must carry the same version
{
    const want = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    const man = (fs.readFileSync(path.join(ROOT, 'CSXS', 'manifest.xml'), 'utf8').match(/ExtensionBundleVersion="([^"]*)"/) || [])[1];
    const hostV = (fs.readFileSync(path.join(ROOT, 'host', 'index.jsx'), 'utf8').match(/var VERSION = '([^']*)'/) || [])[1];
    if (man !== want || hostV !== want) {
        console.error(`Version mismatch: package.json ${want}, manifest ${man}, host ${hostV}.`);
        process.exit(1);
    }
}
fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(BUILD, { recursive: true });

// ---- staged extension ------------------------------------------------------------------
const STAGE = path.join(BUILD, 'payload');
const EXT = path.join(STAGE, 'outline-all-text');
for (const part of ['CSXS', 'client', 'host', 'README.md', 'LICENSE']) {
    fs.cpSync(path.join(ROOT, part), path.join(EXT, part), {
        recursive: true,
        dereference: true, // copy files, never links
        filter: (src) => !/(^|[\\/])(\.DS_Store|__MACOSX|Thumbs\.db)$/.test(src),
    });
}
const bad = run('find', [EXT, '(', '-type', 'l', '-o', '-name', '.DS_Store', ')']).trim();
if (bad) throw new Error(`Package would contain links or .DS_Store:\n${bad}`);

// ---- signing -----------------------------------------------------------------------------
// The installers ship the files exactly as they come out of the signed .zxp (with
// META-INF/signatures.xml), so Illustrator can check the signature in place.
let ROOTDIR = STAGE; // folder that holds outline-all-text/
const ZXP = path.join(DIST, `${NAME}.zxp`);
if (SIGNED) {
    const pass = fs.readFileSync(PASSFILE, 'utf8').trim();
    try {
        run(ZXPSIGN, ['-sign', EXT, ZXP, P12, pass, '-tsa', TSA]);
    } catch (e) {
        console.warn(`Timestamp server ${TSA} failed (${(e.stderr || e.message).trim()}); signing without a timestamp.`);
        fs.rmSync(ZXP, { force: true });
        run(ZXPSIGN, ['-sign', EXT, ZXP, P12, pass]);
    }
    const v = run(ZXPSIGN, ['-verify', ZXP]);
    if (!/verified successfully/i.test(v)) throw new Error(`Signature check failed:\n${v}`);
    ROOTDIR = path.join(BUILD, 'signed');
    const out = path.join(ROOTDIR, 'outline-all-text');
    fs.mkdirSync(out, { recursive: true });
    run('unzip', ['-q', ZXP, '-d', out]);
    const v2 = run(ZXPSIGN, ['-verify', out]);
    if (!/verified successfully/i.test(v2)) throw new Error(`Unpacked signature check failed:\n${v2}`);
} else {
    console.warn('Building UNSIGNED installers (they turn on CEP debug mode). See README.md.');
}
const PAYLOAD = path.join(ROOTDIR, 'outline-all-text');

const readme = (osName) => `Outline All Text - Illustrator extension
=========================================

Outlines every text in your Illustrator file in one click: point, area and path text, text on
locked or hidden layers, in locked or hidden objects, and inside symbols and envelopes. Locks and
hidden states are put back afterwards. It saves an outlined copy (name_outlined.ai, and a print
PDF if you want), keeps your file with its live text, and checks that no font is left in the copy.
Free and open source, GPL-3.0 or later (see LICENSE.txt).
Needs Illustrator 2021 (25.0) or later; tested on 2026.

Install (${osName})
${osName === 'macOS' ? `1. Quit Illustrator.
2. Open ${NAME}-macOS.pkg. macOS may say it is from an unidentified developer:
   right-click the file, choose Open, then Open again. Enter your password when asked.
3. Start Illustrator and open Window > Extensions > Outline All Text.

Uninstall: double-click Uninstall.command (right-click > Open the first time).` : `1. Quit Illustrator.
2. Unzip this whole folder (do not run the installer from inside the zip).
3. Double-click Install.cmd. If Windows shows "Windows protected your PC", click
   More info, then Run anyway.
4. Start Illustrator and open Window > Extensions > Outline All Text.

Uninstall: double-click Uninstall.cmd.`}
${SIGNED ? `
The extension is signed (${NAME}.zxp is included too). If you prefer, install that
.zxp with a ZXP installer instead of the steps above.
` : `
About debug mode
This build of the extension is not signed, so the installer turns on Adobe's CEP
"PlayerDebugMode" setting for your user. That setting lets Illustrator load unsigned
extensions. It stays on after uninstalling, because other extensions may rely on it.
`}`;

// ---- macOS: component pkg + product archive -----------------------------------------------
const pkgArgs = ['--root', ROOTDIR, '--install-location', '/Library/Application Support/Adobe/CEP/extensions',
    '--identifier', ID, '--version', VERSION, '--ownership', 'recommended'];
if (!SIGNED) {
    const SCRIPTS = path.join(BUILD, 'scripts');
    fs.mkdirSync(SCRIPTS);
    fs.writeFileSync(path.join(SCRIPTS, 'postinstall'), `#!/bin/sh
# Turn on CEP debug mode for the user who is logged in at the console (the pkg runs as root).
U=$(stat -f %Su /dev/console)
if [ -n "$U" ] && [ "$U" != "root" ]; then
    for v in 9 10 11 12 13; do
        sudo -u "$U" defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1
    done
fi
exit 0
`, { mode: 0o755 });
    pkgArgs.push('--scripts', SCRIPTS);
}
const component = path.join(BUILD, 'component.pkg');
run('pkgbuild', [...pkgArgs, component]);
const distXml = path.join(BUILD, 'distribution.xml');
fs.writeFileSync(distXml, `<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
    <title>Outline All Text for Adobe Illustrator</title>
    <options customize="never" require-scripts="false" hostArchitectures="arm64,x86_64"/>
    <domains enable_anywhere="false" enable_currentUserHome="false" enable_localSystem="true"/>
    <choices-outline><line choice="default"><line choice="${ID}"/></line></choices-outline>
    <choice id="default"/>
    <choice id="${ID}" visible="false"><pkg-ref id="${ID}"/></choice>
    <pkg-ref id="${ID}" version="${VERSION}" onConclusion="none">component.pkg</pkg-ref>
</installer-gui-script>
`);
const pkg = path.join(DIST, `${NAME}-macOS.pkg`);
run('productbuild', ['--distribution', distXml, '--package-path', BUILD, pkg]);

const MAC = path.join(BUILD, `${NAME}-macOS`);
fs.mkdirSync(MAC);
fs.copyFileSync(pkg, path.join(MAC, path.basename(pkg)));
if (SIGNED) fs.copyFileSync(ZXP, path.join(MAC, path.basename(ZXP)));
fs.writeFileSync(path.join(MAC, 'Uninstall.command'), `#!/bin/sh
echo "Removing Outline All Text. Your password may be asked."
sudo rm -rf "/Library/Application Support/Adobe/CEP/extensions/outline-all-text"
sudo pkgutil --forget ${ID} >/dev/null 2>&1
echo "Done. Restart Illustrator."
`, { mode: 0o755 });
fs.writeFileSync(path.join(MAC, 'Read me.txt'), readme('macOS'));
// the "Not Opened" help for macOS
const macHelp = `Installing Outline All Text on a Mac: "Not Opened" warning

This message is normal and the file is safe. macOS shows it for installers that aren't registered
with Apple. Please install it one of these ways:

Option 1: System Settings (easiest)
1. In the warning, click "Done". Don't click "Move to Bin" / "Move to Trash".
2. Right away, open System Settings → Privacy & Security.
3. Scroll down to "${NAME}-macOS.pkg was blocked…" and click "Open Anyway".
   (The button only shows for a while after the warning. If it isn't there, double-click the .pkg
   again, click "Done", and look again.)
4. Enter your Mac password, then click "Open". The installer will start.
(On newer macOS versions, right-click → Open no longer works for this. Use the steps above.)

Option 2: Terminal (always works)
Open Terminal (Applications → Utilities), type the first part of this line with a space at the end:
    sudo installer -target / -pkg 
then drag the .pkg file from Finder into the Terminal window (that types its path), press Return
and enter your Mac password (nothing shows while you type it). When it says "The install was
successful", it is done. If the file is in your Downloads folder, this whole line also works:
    sudo installer -target / -pkg ~/Downloads/${NAME}-macOS.pkg

${SIGNED ? `Option 3: ZXP Installer
Install ${NAME}.zxp with the free "ZXP Installer" app by aescripts. This way the warning doesn't
appear at all.
` : ''}
After installing: restart Illustrator and open Window → Extensions → Outline All Text. 
If anything doesn't work, open an issue on the project's GitHub page.
`;
fs.writeFileSync(path.join(MAC, 'Mac install help (English).txt'), macHelp);
fs.writeFileSync(path.join(DIST, 'Mac install help (English).txt'), macHelp);
fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(MAC, 'LICENSE.txt'));
run('zip', ['-r', '-X', '-q', path.join(DIST, `${NAME}-macOS.zip`), path.basename(MAC)], { cwd: BUILD });

// ---- Windows: folder + .cmd scripts --------------------------------------------------------
const WIN = path.join(BUILD, `${NAME}-Windows`);
fs.mkdirSync(WIN);
fs.cpSync(PAYLOAD, path.join(WIN, 'outline-all-text'), { recursive: true });
if (SIGNED) fs.copyFileSync(ZXP, path.join(WIN, path.basename(ZXP)));
fs.writeFileSync(path.join(WIN, 'Install.cmd'), crlf(`@echo off
setlocal
title Outline All Text installer
set "SRC=%~dp0outline-all-text"
set "DEST=%APPDATA%\\Adobe\\CEP\\extensions\\outline-all-text"
if not exist "%SRC%\\CSXS\\manifest.xml" (
    echo Could not find the outline-all-text folder next to this file.
    echo Unzip the whole download first, then run Install.cmd again.
    pause
    exit /b 1
)
echo Installing Outline All Text to:
echo   %DEST%
if exist "%DEST%" rmdir /s /q "%DEST%"
xcopy "%SRC%" "%DEST%\\" /e /i /q /y >nul
if errorlevel 1 (
    echo Copy failed. Close Illustrator and try again.
    pause
    exit /b 1
)
${SIGNED ? 'rem The extension is signed, so CEP debug mode is not needed.' : `rem An unsigned extension needs CEP debug mode (Illustrator 2019 and later).
for %%v in (9 10 11 12 13) do reg add "HKCU\\Software\\Adobe\\CSXS.%%v" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul`}
echo.
echo Done. Start Illustrator and open Window ^> Extensions ^> Outline All Text.
pause
`));
fs.writeFileSync(path.join(WIN, 'Uninstall.cmd'), crlf(`@echo off
set "DEST=%APPDATA%\\Adobe\\CEP\\extensions\\outline-all-text"
if exist "%DEST%" rmdir /s /q "%DEST%"
echo Outline All Text removed. Restart Illustrator.
pause
`));
fs.writeFileSync(path.join(WIN, 'Read me.txt'), crlf(readme('Windows')));
fs.writeFileSync(path.join(WIN, 'LICENSE.txt'), crlf(fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8')));
run('zip', ['-r', '-X', '-q', path.join(DIST, `${NAME}-Windows.zip`), path.basename(WIN)], { cwd: BUILD });

fs.rmSync(BUILD, { recursive: true, force: true });
console.log(SIGNED ? 'Signed build' : 'Unsigned build');
for (const f of fs.readdirSync(DIST)) {
    const s = fs.statSync(path.join(DIST, f)).size;
    console.log(`${f.padEnd(34)} ${(s / 1024).toFixed(0).padStart(6)} KB`);
}
