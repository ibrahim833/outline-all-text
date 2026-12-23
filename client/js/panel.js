// Copyright (C) 2026 Ibrahim Hossain. SPDX-License-Identifier: GPL-3.0-or-later
// Outline All Text panel: shows what text the open file holds (OutlineText.scan in
// host/index.jsx), collects the options and calls OutlineText.run(). Settings are remembered.
(function () {
    'use strict';
    const cep = window.__adobe_cep__ || null;
    const $ = (id) => document.getElementById(id);
    const KEY = 'outlineAllText.settings.v2';   // v2: text inside symbols is on by default

    const state = Object.assign({
        scope: 'doc', locked: true, hidden: true, symbols: true, envelopes: true, empty: true, stopMissing: true,
        mode: 'copy', suffix: '_outlined', folder: '', pdf: false, openCopy: false,
    }, (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } })());
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* private mode */ } };

    // ---- theme: follow Illustrator's panel colour ------------------------------------------
    const clamp255 = (v) => Math.max(0, Math.min(255, v));
    const hex = (c) => '#' + [c.red, c.green, c.blue].map((v) => Math.round(clamp255(v)).toString(16).padStart(2, '0')).join('');
    const shade = (c, d) => hex({ red: c.red + d, green: c.green + d, blue: c.blue + d });
    function applyTheme() {
        if (!cep) return;
        try {
            const c = JSON.parse(cep.getHostEnvironment()).appSkinInfo.panelBackgroundColor.color;
            const light = 0.299 * c.red + 0.587 * c.green + 0.114 * c.blue > 128;
            const root = document.documentElement;
            root.classList.toggle('light', light);
            root.style.setProperty('--bg', hex(c));
            root.style.setProperty('--raised', shade(c, light ? -12 : 9));
            root.style.setProperty('--sunk', shade(c, light ? 22 : -10));
            root.style.setProperty('--line', shade(c, light ? -44 : 24));
        } catch (e) { /* keep the default dark theme */ }
    }

    // ---- talking to Illustrator --------------------------------------------------------------
    const host = (code) => new Promise((ok) => (cep ? cep.evalScript(code, ok) : ok('EvalScript error.')));
    // ExtendScript reads the JSON as a string literal; escape non-ASCII so encoding can't bite.
    const literal = (obj) => JSON.stringify(JSON.stringify(obj)).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
    async function freshHost() {
        try {
            const p = decodeURI(cep.getSystemPath('extension')).replace(/^file:\/\/\/?(?=[A-Za-z]:)/, '').replace(/^file:\/\//, '');
            if (p) await host(`$.evalFile(${JSON.stringify(p + '/host/index.jsx')})`);
        } catch (e) { /* the one Illustrator loaded stays */ }
    }
    async function call(fn, opts) {
        const r = await host(`OutlineText.${fn}(${literal(opts)})`);
        try { return JSON.parse(r); } catch (e) {
            return { ok: false, error: !r || r === 'EvalScript error.' ? 'Illustrator did not run the script. Reopen the panel or restart Illustrator.' : String(r) };
        }
    }
    function status(msg, kind) {
        const el = $('status');
        el.textContent = msg || '';
        el.className = 'status' + (kind ? ' ' + kind : '');
    }
    function pickFolder() {
        const fs = window.cep && window.cep.fs;
        if (!fs) return '';
        const r = fs.showOpenDialogEx ? fs.showOpenDialogEx(false, true, 'Save the outlined files to', state.folder || '', [])
                                      : fs.showOpenDialog(false, true, 'Save the outlined files to', state.folder || '', []);
        return r && !r.err && r.data && r.data.length ? r.data[0] : '';
    }
    // where to save a file that has never been saved
    function pickSave(name) {
        const fs = window.cep && window.cep.fs, title = 'Save ' + name + ' with its live text first';
        if (!fs) return '';
        const r = fs.showSaveDialogEx ? fs.showSaveDialogEx(title, state.folder || '', ['ai'], name + '.ai', '', 'Save', 'Save as:')
            : fs.showSaveDialog ? fs.showSaveDialog(title, state.folder || '', ['ai'], name + '.ai') : null;
        const p = r && !r.err ? (Array.isArray(r.data) ? r.data[0] : r.data) : '';
        return p ? p.replace(/(\.ai)?$/i, '.ai') : '';
    }
    // a question in the panel itself: resolves with the value of the button pressed, '' for Cancel
    function ask(title, text, buttons) {
        status('');
        return new Promise((ok) => {
            $('askTitle').textContent = title; $('askText').textContent = text;
            const row = $('askButtons'); row.textContent = '';
            buttons.concat([['', 'Cancel']]).forEach(([v, label], i) => {
                const b = document.createElement('button');
                b.type = 'button'; b.textContent = label; b.className = i ? 'btn' : 'go';
                b.addEventListener('click', () => { $('ask').hidden = true; ok(v); });
                row.appendChild(b);
            });
            $('ask').hidden = false; row.firstChild.focus();
        });
    }
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const n = (x, one, many) => x + ' ' + (x === 1 ? one : many);

    // ---- the scan ------------------------------------------------------------------------------
    let lastScan = null;
    function showScan(res) {
        const out = $('scanOut');
        if (!res || !res.ok) { out.innerHTML = `<p class="empty-doc">${esc(res ? res.error : '')}</p>`; return; }
        lastScan = res;
        if (!res.docs.length) { out.innerHTML = '<p class="empty-doc">Open a document in Illustrator.</p>'; namePreview(); return; }
        const sum = (k) => res.docs.reduce((a, d) => a + (Array.isArray(d[k]) ? d[k].length : d[k]), 0);
        const fonts = [], missing = [];
        res.docs.forEach((d) => { d.fonts.concat(d.otherFonts).forEach((f) => { if (!fonts.includes(f)) fonts.push(f); }); d.missing.forEach((f) => { if (!missing.includes(f)) missing.push(f); }); });
        const title = res.docs.length === 1
            ? esc(res.docs[0].name) + (state.scope === 'sel' ? ` <span class="sub">· selection (${n(res.docs[0].selection, 'object', 'objects')})</span>` : '')
            : n(res.docs.length, 'open file', 'open files');
        const total = sum('total');
        const stat = (k, lbl, hot) => `<div class="stat${hot && sum(k) ? ' hot' : ''}"><b>${sum(k)}</b><span>${lbl}</span></div>`;
        out.innerHTML = `<p class="docname">${title}</p>
          <div class="stats">
            <div class="stat big"><b>${total}</b><span>${total === 1 ? 'text to outline' : 'texts to outline'}</span></div>
            ${stat('point', 'point')}${stat('area', 'area')}${stat('path', 'on a path')}${stat('empty', 'empty', true)}
            ${stat('locked', 'locked', true)}${stat('hidden', 'hidden', true)}${stat('overset', 'overset', true)}${stat('symbols', 'symbols', true)}
          </div>
          <p class="fonts">${fonts.length ? '<b>Fonts:</b> ' + fonts.map((f) => missing.includes(f) ? `<span class="miss">${esc(f)} (missing)</span>` : esc(f)).join(', ') : ''}
          ${missing.length ? '<br><span class="miss">A missing font would be outlined in the font Illustrator put in its place. Install it first.</span>' : ''}
          ${sum('symbols') ? '<br>Symbols: text inside them isn’t counted above; «Text inside symbols» outlines it too.' : ''}
          ${sum('otherFonts') ? '<br>Not counted above: text in ' + [...new Set(res.docs.flatMap((d) => d.otherFonts))].map(esc).join(', ') + ' inside symbols, envelopes, graphs or masks.' : ''}
          ${sum('overset') ? '<br>Overset: area or path text that doesn’t fit. Only what shows is outlined.' : ''}</p>`;
        namePreview();
    }
    let scanning = false, again = false, scanMs = 0;
    async function rescan() {
        if (!cep) return;
        if (scanning) { again = true; return; }
        scanning = true;
        const t = Date.now();
        showScan(await call('scan', { scope: state.scope }));
        scanMs = Date.now() - t;
        scanning = false;
        if (again) { again = false; rescan(); }
    }

    // ---- options -------------------------------------------------------------------------------
    function seg(id, key, after) {
        const el = $(id);
        const paint = () => el.querySelectorAll('button').forEach((b) => b.classList.toggle('is-on', b.dataset.v === state[key]));
        el.addEventListener('click', (e) => {
            const b = e.target.closest('button'); if (!b) return;
            state[key] = b.dataset.v; save(); paint(); if (after) after();
        });
        paint();
    }
    function check(id) {
        const el = $(id);
        el.checked = !!state[id];
        el.addEventListener('change', () => { state[id] = el.checked; save(); });
    }
    function namePreview() {
        const d = lastScan && lastScan.docs && lastScan.docs[0];
        const end = state.suffix || '_outlined';
        let stem = d ? d.name.replace(/\.(ai|eps|pdf|svg)$/i, '') : 'design';
        if (stem.length > end.length && stem.endsWith(end)) stem = stem.slice(0, -end.length);
        $('namePreview').textContent = 'Saves ' + stem + end + '.ai' + (lastScan && lastScan.docs.length > 1 ? ' and the same for each file.' : '');
    }
    function modeChanged() {
        $('copyOpts').hidden = state.mode !== 'copy';
        $('inplaceHint').hidden = state.mode === 'copy';
    }
    function bind() {
        seg('scope', 'scope', () => { rescan(); $('go').textContent = state.scope === 'sel' ? 'Outline selected text' : state.scope === 'all' ? 'Outline all open files' : 'Outline all text'; });
        seg('mode', 'mode', modeChanged);
        ['locked', 'hidden', 'symbols', 'envelopes', 'empty', 'stopMissing', 'pdf', 'openCopy'].forEach(check);
        $('suffix').value = state.suffix;
        $('suffix').addEventListener('input', () => { state.suffix = $('suffix').value.replace(/[\\/:*?"<>|]/g, ''); save(); namePreview(); });
        $('folderPath').textContent = state.folder;
        $('folderBtn').addEventListener('click', () => { const f = pickFolder(); if (f) { state.folder = f; save(); $('folderPath').textContent = f; } });
        $('folderClear').addEventListener('click', () => { state.folder = ''; save(); $('folderPath').textContent = ''; });
        $('rescan').addEventListener('click', rescan);
        $('go').addEventListener('click', go);
        modeChanged();
        $('go').textContent = state.scope === 'sel' ? 'Outline selected text' : state.scope === 'all' ? 'Outline all open files' : 'Outline all text';
    }

    // ---- run ------------------------------------------------------------------------------------
    function report(res) {
        $('reportSec').hidden = false;
        const warn = [], lines = [];
        res.docs.forEach((d) => {
            if (d.error) { warn.push(`${d.name}: ${d.error}`); return; }
            if (d.stopped) {
                warn.push(`${d.name}: stopped, nothing changed. Missing font${d.missing.length > 1 ? 's' : ''}: ${d.missing.join(', ')}. Install ${d.missing.length > 1 ? 'them' : 'it'}, or untick «Stop if a font is missing».`);
                return;
            }
            lines.push(d.name);
            if (d.nothing) lines.push('  No live text to outline; no copy was saved');
            else lines.push(`  ${n(d.outlined, 'text', 'texts')} outlined (${d.point} point, ${d.area} area, ${d.path} on a path)`);
            if (d.envelopes) lines.push(`  ${n(d.envelopes, 'envelope', 'envelopes')} with text expanded`);
            if (d.emptyRemoved) lines.push(`  ${n(d.emptyRemoved, 'empty text frame', 'empty text frames')} deleted`);
            if (d.symbolsBroken) lines.push(`  ${n(d.symbolsBroken, 'symbol', 'symbols')} with text broken apart`);
            if (d.skippedLocked) lines.push(`  ${d.skippedLocked} locked left as text`);
            if (d.skippedHidden) lines.push(`  ${d.skippedHidden} hidden left as text`);
            lines.push(`  Live text left: ${d.left}`);
            if (d.checked) lines.push(d.fontsLeft.length ? `  Font check: still in the saved file: ${d.fontsLeft.join(', ')}` : '  Font check: ✓ no fonts left in the saved file');
            if (d.saved) lines.push('  Saved: ' + d.saved);
            if (d.pdf) lines.push('  PDF: ' + d.pdf);
            if (d.missing.length) warn.push(`${d.name}: outlined with a substitute for the missing font ${d.missing.join(', ')}.`);
            if (d.overset.length) warn.push(`${d.name}: ${n(d.overset.length, 'text didn’t', 'texts didn’t')} fit its box; the hidden part was dropped: ${d.overset.slice(0, 5).join(' · ')}`);
            if (d.failed.length) warn.push(`${d.name}: ${d.failed.length} could not be outlined: ${d.failed.slice(0, 5).join(' · ')}`);
            if (d.symbolsLeft && !state.symbols) warn.push(`${d.name}: ${n(d.symbolsLeft, 'symbol is', 'symbols are')} left; any text inside them is still live. Tick «Text inside symbols» to outline it.`);
            if (d.fontsLeft.length && state.scope !== 'sel') warn.push(`${d.name}: the saved file still uses ${d.fontsLeft.join(', ')}. Look for text you left as it is, or in a graph, a blend or an opacity mask.`);
            if (d.graphs) warn.push(`${d.name}: ${n(d.graphs, 'graph has', 'graphs have')} live text. Ungroup the graph in Illustrator first (Object › Ungroup), then run again.`);
            if (d.lostLinks) warn.push(`${d.name}: ${n(d.lostLinks, 'linked file is', 'linked files are')} missing. Relink in Illustrator (Window › Links) before you print.`);
            if (d.linked.length) warn.push(`${d.name}: linked files can hold live text of their own: ${d.linked.slice(0, 5).join(', ')}. Outline those files too, or embed them.`);
        });
        $('warnings').innerHTML = warn.map((w) => `<li>${esc(w)}</li>`).join('');
        $('report').textContent = lines.join('\n');
        $('report').hidden = !lines.length;
    }
    // Illustrator's side answers with a question when live text or an earlier copy could be lost.
    // Ask it here and call again with the answer, until it runs or the user cancels (null).
    async function runAsking(opts) {
        while (true) {
            status('Outlining…', 'busy');
            await new Promise((r) => setTimeout(r, 40));
            const res = await call('run', opts);
            if (res.ok) return res;
            if (res.needSaveAs) {
                const many = res.needSaveAs.length > 1;
                if (!await ask('Save it first', `${res.needSaveAs.join(', ')} ${many ? 'have' : 'has'} never been saved. Save ${many ? 'them' : 'it'} with the live text, and the outlined copy goes next to ${many ? 'them' : 'it'}.`, [['save', 'Save…']])) return null;
                opts.saveTo = opts.saveTo || {};
                for (const name of res.needSaveAs) { const p = pickSave(name); if (!p) return null; opts.saveTo[name] = p; }
            } else if (res.needSave) {
                if (!await ask('Unsaved changes', `${res.needSave.join(', ')} ${res.needSave.length > 1 ? 'have' : 'has'} changes you haven’t saved. Save first, so your live-text file keeps them?`, [['save', 'Save and outline']])) return null;
                opts.saveFirst = true;
            } else if (res.needExists) {
                const a = await ask('There is a copy already', `${res.needExists.join(', ')} ${res.needExists.length > 1 ? 'are' : 'is'} already in the folder.`, [['number', 'Keep both'], ['replace', 'Replace']]);
                if (!a) return null;
                opts.exists = a;
            } else return res;
        }
    }
    let running = false;
    async function go() {
        if (!cep) { status('Open this panel inside Illustrator (Window › Extensions › Outline All Text).', 'err'); return; }
        if (running) return;
        running = true; $('go').disabled = true;
        let res = null;
        try { res = await runAsking(Object.assign({}, state, { suffix: state.suffix || '_outlined' })); }
        finally { running = false; $('go').disabled = false; }
        if (!res) { status('Cancelled. Nothing was outlined.'); rescan(); return; }
        if (!res.ok) { status(res.error || 'Something went wrong.', 'err'); rescan(); return; }
        report(res);
        const done = res.docs.filter((d) => !d.stopped && !d.error), outlined = done.reduce((a, d) => a + d.outlined, 0);
        const left = done.some((d) => d.fontsLeft.length);
        if (!done.length) status(res.docs.some((d) => d.stopped) ? 'Stopped: a font is missing. Nothing was changed.' : 'It didn’t work; see Last run.', 'err');
        else if (done.every((d) => d.nothing)) status('No live text to outline.', 'ok');
        else status(`Done · ${n(outlined, 'text', 'texts')} outlined` + (done.length > 1 ? ` in ${done.length} files` : '') + (state.mode === 'copy' ? ' · your live text is kept' : '')
            + (left && state.scope !== 'sel' ? ' · some live text is left, see Last run' : ''), left && state.scope !== 'sel' ? 'err' : 'ok');
        rescan();
    }

    // ---- start ----------------------------------------------------------------------------------
    applyTheme();
    bind();
    if (cep) {
        cep.addEventListener('com.adobe.csxs.events.ThemeColorChanged', applyTheme);
        ['documentAfterActivate', 'documentAfterDeactivate', 'documentAfterSave'].forEach((ev) => cep.addEventListener(ev, () => rescan()));
        // the user edits between runs: count again whenever the mouse comes back to the panel,
        // unless the file is so big that counting would be felt (Rescan is there for those)
        let t = 0;
        document.addEventListener('mouseenter', () => { if (scanMs < 400 && Date.now() - t > 1500) { t = Date.now(); rescan(); } });
        // Illustrator loads host/index.jsx once per session; load it again so an update needs no restart
        freshHost().then(() => host('typeof OutlineText === "undefined" ? "" : OutlineText.version')).then((v) => {
            $('ver').textContent = v && !/error/i.test(v) ? v : '';
            rescan();
        });
    } else {
        // opened in a browser: show a sample so the layout can be checked
        showScan({ ok: true, docs: [{ name: 'Brochure A4.ai', total: 128, point: 74, area: 49, path: 5, locked: 12, hidden: 3, empty: 2, overset: ['Our story begins…'], symbols: 1, fonts: ['Inter-Regular', 'Inter-Bold', 'Bornomala-Regular'], otherFonts: ['Anton-Regular'], missing: ['Bornomala-Regular'], selection: 0 }] });
        status('Preview only: open this panel inside Illustrator.');
    }
})();
