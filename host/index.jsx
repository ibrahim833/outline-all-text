// Copyright (C) 2026 Ibrahim Hossain. SPDX-License-Identifier: GPL-3.0-or-later
// Outline All Text: the ExtendScript side of the panel (Illustrator 2021 and later).
//
//   OutlineText.scan('{"scope":"doc"}')   -> JSON: what text there is, before anything changes
//   OutlineText.run('{...options...}')    -> JSON: what was outlined, saved, skipped
//
// Unlike Select All + Type > Create Outlines, it also reaches text on locked or hidden layers,
// locked or hidden objects and groups, and (if asked) text inside symbols (nested ones too) and
// envelopes, then puts every lock and every hidden state back the way it was. In copy mode the
// original is saved before anything changes and opened again at the end, so no live text is lost.
// ES3 only: no JSON object, no Array methods.
var OutlineText = (function () {
    var VERSION = '1.1.0';

    // ---- tiny JSON ------------------------------------------------------------------------------
    function q(s) {
        s = String(s);
        var out = '"', i, c, h;
        for (i = 0; i < s.length; i++) {
            c = s.charCodeAt(i);
            if (c === 34) out += '\\"';
            else if (c === 92) out += '\\\\';
            else if (c < 32 || c > 126) { h = c.toString(16); out += '\\u' + '0000'.substr(h.length) + h; }
            else out += s.charAt(i);
        }
        return out + '"';
    }
    function json(v) {
        var i, a, k;
        if (v === null || v === undefined) return 'null';
        if (typeof v === 'number') return isFinite(v) ? String(v) : 'null';
        if (typeof v === 'boolean') return v ? 'true' : 'false';
        if (typeof v === 'string') return q(v);
        if (v instanceof Array) { a = []; for (i = 0; i < v.length; i++) a.push(json(v[i])); return '[' + a.join(',') + ']'; }
        a = [];
        for (k in v) if (v.hasOwnProperty(k)) a.push(q(k) + ':' + json(v[k]));
        return '{' + a.join(',') + '}';
    }
    function parse(s) { return eval('(' + s + ')'); }
    function has(list, x) { for (var i = 0; i < list.length; i++) if (list[i] === x) return true; return false; }

    // ---- where an item sits ----------------------------------------------------------------------
    // Ancestors up to the document: groups (and other containers) first, then the layer chain.
    function ancestors(item) {
        var out = [], p = item.parent;
        while (p && p.typename !== 'Document') { out.push(p); p = p.parent; }
        return out;
    }
    function lockedBy(item) {
        if (item.locked) return true;
        var a = ancestors(item), i;
        for (i = 0; i < a.length; i++) if (a[i].locked) return true;
        return false;
    }
    function hiddenBy(item) {
        if (item.hidden) return true;
        var a = ancestors(item), i;
        for (i = 0; i < a.length; i++) {
            if (a[i].typename === 'Layer') { if (!a[i].visible) return true; }
            else if (a[i].hidden) return true;
        }
        return false;
    }
    function selectedBy(item) {
        if (item.selected) return true;
        var a = ancestors(item), i;
        for (i = 0; i < a.length; i++) if (a[i].typename !== 'Layer' && a[i].selected) return true;
        return false;
    }

    // ---- text facts --------------------------------------------------------------------------------
    function kindOf(t) {
        if (t.kind === TextType.AREATEXT) return 'area';
        if (t.kind === TextType.PATHTEXT) return 'path';
        return 'point';
    }
    function isEmpty(t) {
        try { return !/\S/.test(t.contents); } catch (e) { return false; }
    }
    // Area and path text whose last characters don't fit: outlining keeps only what shows.
    function isOverset(t) {
        if (t.kind === TextType.POINTTEXT) return false;
        try {
            var ln = t.lines.length, ch = t.characters.length, used = 0, i;
            if (ch === 0) return false;
            if (ln === 0) return true;
            for (i = 0; i < ln; i++) used += t.lines[i].characters.length;
            // paragraph returns are not part of any line
            var paras = t.paragraphs.length;
            return used + paras < ch;
        } catch (e) { return false; }
    }
    function label(t) {
        var s = '';
        try { s = String(t.contents).replace(/[\r\n\u0003]+/g, ' '); } catch (e) {}
        if (s.length > 34) s = s.substr(0, 33) + '\u2026';
        return s || '(empty)';
    }
    // Is this font installed? Illustrator puts a missing font in app.textFonts as well, so finding it
    // by name proves nothing. What gives it away is that its names are made up from the PostScript
    // name: Foo-Bold gets the family "Foo Bold" and the style "Bold", FooMJ the family "FooMJ" and
    // an empty style. (Measured in Illustrator 30.8: of 1672 entries only Apple Chancery, which is
    // installed, looks the same.) The cache lasts one call: fonts come and go while the panel is open.
    var fontOk = {};
    function fontKnown(name) {
        if (fontOk.hasOwnProperty(name)) return fontOk[name];
        var ok = false, f, cut = name.lastIndexOf('-');
        try {
            f = app.textFonts.getByName(name);
            ok = name === 'Apple-Chancery' ||
                !(f.family === name.replace(/-/g, ' ') && f.style === (cut < 0 ? '' : name.substr(cut + 1)));
        } catch (e) { ok = false; }
        fontOk[name] = ok;
        return ok;
    }
    // The fonts the last save wrote into the file's metadata: every font in use on the page, also
    // in symbols, envelopes, graphs and masks that scripts can't look into. Right after a save it
    // is the proof that nothing is left live.
    function savedFonts(doc) {
        var out = [], m, i, n;
        try {
            m = String(doc.XMPString).match(/<stFnt:fontName>[^<]*/g) || [];
            for (i = 0; i < m.length; i++) { n = m[i].replace('<stFnt:fontName>', ''); if (n && !has(out, n)) out.push(n); }
        } catch (e) {}
        return out;
    }
    function fontsOf(t, into) {
        var r, i, n;
        try {
            r = t.textRanges;
            for (i = 0; i < r.length; i++) {
                try { n = r[i].characterAttributes.textFont.name; } catch (e) { n = ''; }
                if (n && !has(into, n)) into.push(n);
            }
        } catch (e) {}
    }

    // the frames a run works on
    function framesOf(doc, scope) {
        var out = [], i, t;
        for (i = 0; i < doc.textFrames.length; i++) {
            t = doc.textFrames[i];
            if (scope === 'sel' && !selectedBy(t)) continue;
            out.push(t);
        }
        return out;
    }

    // what scripts can't outline: graphs, and placed files that can carry their own live text
    function outOfReach(doc, r) {
        var i, n;
        r.lostLinks = 0;
        try { r.graphs = doc.graphItems.length; } catch (e) {}
        for (i = 0; i < doc.placedItems.length; i++) {
            try { n = File.decode(doc.placedItems[i].file.name); } catch (e) { n = ''; r.lostLinks++; }
            if (/\.(ai|pdf|eps|svg)$/i.test(n) && !has(r.linked, n)) r.linked.push(n);
        }
    }
    // the document's file on disk, '' when it has never been saved (or the file is gone)
    function fileOf(doc) {
        try { if (doc.path && doc.path.fsName && doc.fullName.exists) return doc.fullName.fsName; } catch (e) {}
        return '';
    }

    function scanDoc(doc, scope) {
        var r = { name: doc.name, file: '', total: 0, point: 0, area: 0, path: 0, locked: 0, hidden: 0, empty: 0, overset: [], symbols: 0, graphs: 0, lostLinks: 0, linked: [], fonts: [], otherFonts: [], missing: [], selection: 0, dirty: false };
        r.file = fileOf(doc); r.dirty = !doc.saved;
        var list = framesOf(doc, scope), i, t;
        r.total = list.length;
        for (i = 0; i < list.length; i++) {
            t = list[i];
            r[kindOf(t)]++;
            if (lockedBy(t)) r.locked++;
            if (hiddenBy(t)) r.hidden++;
            if (isEmpty(t)) r.empty++;
            else if (isOverset(t) && r.overset.length < 50) r.overset.push(label(t));
            fontsOf(t, r.fonts);
        }
        if (scope !== 'sel' && r.file && !r.dirty) {
            var sf = savedFonts(doc);
            for (i = 0; i < sf.length; i++) if (!has(r.fonts, sf[i])) r.otherFonts.push(sf[i]);
        }
        for (i = 0; i < r.fonts.length; i++) if (!fontKnown(r.fonts[i])) r.missing.push(r.fonts[i]);
        for (i = 0; i < r.otherFonts.length; i++) if (!fontKnown(r.otherFonts[i])) r.missing.push(r.otherFonts[i]);
        r.fonts.sort();
        r.symbols = doc.symbolItems.length;
        outOfReach(doc, r);
        try { r.selection = doc.selection ? doc.selection.length : 0; } catch (e) { r.selection = 0; }
        return r;
    }

    function scan(optsJson) {
        fontOk = {};
        try {
            var o = parse(optsJson || '{}'), docs = [], i;
            if (app.documents.length === 0) return json({ ok: true, docs: [] });
            if (o.scope === 'all') for (i = 0; i < app.documents.length; i++) docs.push(scanDoc(app.documents[i], 'doc'));
            else docs.push(scanDoc(app.activeDocument, o.scope));
            return json({ ok: true, docs: docs });
        } catch (e) {
            return json({ ok: false, error: String(e.message || e) + (e.line ? ' (line ' + e.line + ')' : '') });
        }
    }

    // ---- symbols and envelopes -----------------------------------------------------------------------
    // Both are opened up only when they hold text. Looking inside means taking one apart, so a copy
    // on a scratch layer is used for that.
    var SCRATCH = 'outline-all-text scratch', wrapN = 0;
    function onScratch(doc, fn) {
        var act = doc.activeLayer, tl = doc.layers.add(), r;
        tl.name = SCRATCH;
        try { r = fn(tl); } finally {
            try { tl.locked = false; tl.visible = true; tl.remove(); } catch (e) {}
            try { doc.activeLayer = act; } catch (e2) {}
        }
        return r;
    }
    function inside(item, name) {
        var a = ancestors(item), i;
        for (i = 0; i < a.length; i++) if (a[i].name === name) return true;
        return false;
    }
    // Takes one item apart inside a temporary group, so what comes out of it can be found, put back
    // in its place in the stack and given the item's own lock and hidden state.
    function takeApart(item, undo, act) {
        var a = ancestors(item), i, L = item.locked, H = item.hidden, name = 'oat-wrap-' + (++wrapN), g, kids = [];
        for (i = 0; i < a.length; i++) open(a[i], undo);
        item.locked = false; item.hidden = false;
        g = item.parent.groupItems.add(); g.name = name;
        g.move(item, ElementPlacement.PLACEBEFORE);
        item.move(g, ElementPlacement.PLACEATBEGINNING);
        act(item, name);
        for (i = 0; i < g.pageItems.length; i++) kids.push(g.pageItems[i]);
        return function () {
            for (i = 0; i < kids.length; i++) {
                kids[i].move(g, ElementPlacement.PLACEBEFORE);
                if (L || H) undo.push({ x: kids[i], layer: false, locked: L, hidden: H });
            }
            try { g.remove(); } catch (e) { /* Illustrator drops an emptied group by itself */ }
        };
    }
    // what a symbol holds: text: itself, in an envelope or in a symbol inside it; nested: symbols
    function symbolFacts(doc, sym, facts) {
        var name = sym.name, f, inner = [], i;
        if (facts.hasOwnProperty(name)) return facts[name];
        f = facts[name] = { text: false, nested: false };
        onScratch(doc, function (tl) {
            var inst = tl.symbolItems.add(sym), t = doc.textFrames.length, p = doc.pluginItems.length, i, it;
            inst.breakLink();
            f.text = doc.textFrames.length > t || doc.pluginItems.length > p;
            for (i = 0; i < doc.symbolItems.length; i++) {
                it = doc.symbolItems[i];
                if (inside(it, SCRATCH)) inner.push(it.symbol);   // broken symbols land in a sublayer
            }
        });
        for (i = 0; i < inner.length; i++) if (symbolFacts(doc, inner[i], facts).text) f.text = f.nested = true;
        return f;
    }
    // the items to open up; a locked or hidden one left alone is counted when it holds text
    function targets(items, o, r, holds) {
        var out = [], i, s;
        for (i = 0; i < items.length; i++) {
            s = items[i];
            if (o.scope === 'sel' && !selectedBy(s)) continue;
            if (!o.locked && lockedBy(s)) { if (holds && holds(s)) r.skippedLocked++; continue; }
            if (!o.hidden && hiddenBy(s)) { if (holds && holds(s)) r.skippedHidden++; continue; }
            out.push(s);
        }
        return out;
    }
    function gather(doc, name, frames) {
        for (var i = 0; i < doc.textFrames.length; i++) if (inside(doc.textFrames[i], name)) frames.push(doc.textFrames[i]);
    }
    function breakSymbols(doc, o, r, undo, queue, frames, plugs, facts) {
        var s, f, done;
        while (queue.length) {
            s = queue.pop();
            f = symbolFacts(doc, s.symbol, facts);
            if (!f.text) continue;
            done = takeApart(s, undo, function (item, name) {
                var i, it;
                item.breakLink();
                if (f.nested) for (i = 0; i < doc.symbolItems.length; i++) { it = doc.symbolItems[i]; if (inside(it, name)) queue.push(it); }
                if (o.scope === 'sel') {
                    gather(doc, name, frames);
                    for (i = 0; i < doc.pluginItems.length; i++) if (inside(doc.pluginItems[i], name)) plugs.push(doc.pluginItems[i]);
                }
            });
            done();
            r.symbolsBroken++;
        }
    }
    function expandEnvelopes(doc, o, r, undo, plugs) {
        var i, p, holds;
        for (i = 0; i < plugs.length; i++) {
            p = plugs[i];
            try { if (p.isTracing) continue; } catch (e) {}
            holds = onScratch(doc, function (tl) {
                var d = p.duplicate(tl, ElementPlacement.PLACEATBEGINNING), t = doc.textFrames.length;
                d.locked = false; d.hidden = false;
                doc.selection = null; d.selected = true;
                app.executeMenuCommand('Release Envelope');
                return doc.textFrames.length > t;
            });
            if (!holds) continue;
            takeApart(p, undo, function (item) {
                doc.selection = null; item.selected = true;
                app.executeMenuCommand('Expand Envelope');
            })();
            r.envelopes++;
        }
    }

    // Unlock / show one container or item and remember how it was. Restored in reverse order, so
    // an item touched twice still ends up as it first was.
    function open(x, undo) {
        try {
            if (x.typename === 'Layer') {
                if (x.locked || !x.visible) { undo.push({ x: x, layer: true, locked: x.locked, visible: x.visible }); x.locked = false; x.visible = true; }
            } else if (x.locked || x.hidden) {
                undo.push({ x: x, layer: false, locked: x.locked, hidden: x.hidden }); x.locked = false; x.hidden = false;
            }
        } catch (e) {}
    }
    function restore(undo) {
        for (var i = undo.length - 1; i >= 0; i--) {
            var u = undo[i];
            try {
                if (u.layer) { u.x.visible = u.visible; u.x.locked = u.locked; }
                else { u.x.hidden = u.hidden; u.x.locked = u.locked; }
            } catch (e) { /* the item was outlined or removed: nothing to restore */ }
        }
    }

    // ---- saving -------------------------------------------------------------------------------------
    function stem(doc, suffix) {
        var s = String(doc.name).replace(/\.(ai|eps|pdf|svg)$/i, '');
        // outlining an outlined copy again: name_outlined-2, not name_outlined_outlined
        if (suffix && s.length > suffix.length && s.substr(s.length - suffix.length) === suffix) s = s.substr(0, s.length - suffix.length);
        return s;
    }
    function folderFor(doc, o) {
        if (o.folder) return new Folder(o.folder).fsName;
        return new File(fileOf(doc)).parent.fsName;
    }
    function isOpen(path) {
        for (var i = 0; i < app.documents.length; i++) if (fileOf(app.documents[i]).toLowerCase() === path.toLowerCase()) return true;
        return false;
    }
    // Where the copy goes. "ask" names the file that is in the way. A file that is open in
    // Illustrator, or that this very run wrote, is never replaced: the copy gets a number.
    function target(doc, o, written) {
        var dir = folderFor(doc, o), name = stem(doc, o.suffix) + o.suffix, n = 1, p, taken, busy;
        while (true) {
            p = dir + '/' + name + (n > 1 ? '-' + n : '');
            busy = isOpen(new File(p + '.ai').fsName) || isOpen(new File(p + '.pdf').fsName) || has(written, p.toLowerCase());
            taken = new File(p + '.ai').exists || (o.pdf && new File(p + '.pdf').exists);
            if (!busy && !taken) return { path: p, ask: '' };
            if (!busy && n === 1 && o.exists === 'replace') return { path: p, ask: '' };
            if (!busy && n === 1 && !o.exists) return { path: p, ask: name + '.ai' };
            n++;
        }
    }
    function aiOptions() {
        var s = new IllustratorSaveOptions();
        s.pdfCompatible = true;
        s.embedLinkedFiles = false;
        return s;
    }
    function savePdf(doc, file) {
        var p = new PDFSaveOptions();
        try { p.pDFPreset = '[High Quality Print]'; } catch (e) {}
        p.preserveEditability = false;
        doc.saveAs(file, p);
    }

    // ---- outline one document ------------------------------------------------------------------------
    function runDoc(doc, o, written) {
        var r = { name: doc.name, outlined: 0, point: 0, area: 0, path: 0, emptyRemoved: 0, skippedLocked: 0, skippedHidden: 0,
            symbolsBroken: 0, symbolsLeft: 0, envelopes: 0, graphs: 0, lostLinks: 0, linked: [], failed: [], left: 0, saved: '', pdf: '',
            fontsLeft: [], checked: false, missing: [], stopped: false, nothing: false, overset: [] };
        var copy = o.mode === 'copy', home = copy ? fileOf(doc) : '', list, i, t, a, j, undo = [], k, g, wasL, wasH, fonts = [], syms, plugs, extra = [], facts = {};

        // fonts first: a missing font would be outlined in its substitute
        list = framesOf(doc, o.scope);
        for (i = 0; i < list.length; i++) fontsOf(list[i], fonts);
        if (o.scope !== 'sel' && doc.saved) { a = savedFonts(doc); for (i = 0; i < a.length; i++) if (!has(fonts, a[i])) fonts.push(a[i]); }
        for (i = 0; i < fonts.length; i++) if (!fontKnown(fonts[i])) r.missing.push(fonts[i]);
        if (r.missing.length && o.stopMissing) { r.stopped = true; r.left = list.length; return r; }

        try {
            try {
                // everything the selection holds is noted first: taking things apart changes it
                syms = o.symbols ? targets(doc.symbolItems, o, r, function (x) { return symbolFacts(doc, x.symbol, facts).text; }) : [];
                plugs = o.envelopes ? targets(doc.pluginItems, o, r) : [];
                breakSymbols(doc, o, r, undo, syms, extra, plugs, facts);
                if (o.envelopes && o.scope !== 'sel' && r.symbolsBroken) plugs = targets(doc.pluginItems, o, r);
                if (o.envelopes) expandEnvelopes(doc, o, r, undo, plugs);
                if (o.scope === 'sel') list = list.concat(extra);
                else list = framesOf(doc, o.scope);
                for (i = list.length - 1; i >= 0; i--) {
                    t = list[i];
                    if (!o.locked && lockedBy(t)) { r.skippedLocked++; r.left++; continue; }
                    if (!o.hidden && hiddenBy(t)) { r.skippedHidden++; r.left++; continue; }
                    a = ancestors(t);
                    for (j = 0; j < a.length; j++) open(a[j], undo);
                    wasL = t.locked; wasH = t.hidden;
                    try {
                        t.locked = false; t.hidden = false;
                        if (isEmpty(t)) {
                            if (o.empty) { t.remove(); r.emptyRemoved++; }
                            else { t.locked = wasL; t.hidden = wasH; r.left++; }
                            continue;
                        }
                        if (isOverset(t) && r.overset.length < 50) r.overset.push(label(t));
                        k = kindOf(t);
                        g = t.createOutline();
                        if (wasH) g.hidden = true;
                        if (wasL) g.locked = true;
                        r.outlined++; r[k]++;
                    } catch (e) {
                        try { t.hidden = wasH; t.locked = wasL; } catch (e2) {}
                        r.left++;
                        if (r.failed.length < 50) r.failed.push(label(t) + ': ' + (e.message || e));
                    }
                }
            } finally {
                restore(undo);
            }
            if (o.scope !== 'sel') r.left = doc.textFrames.length;
            r.symbolsLeft = doc.symbolItems.length;
            outOfReach(doc, r);
            try { doc.selection = null; } catch (e3) {}
            r.nothing = !(r.outlined || r.emptyRemoved || r.symbolsBroken || r.envelopes);

            if (copy && !r.nothing) {
                var to = target(doc, o, written).path, ai = new File(to + '.ai'), pdf = new File(to + '.pdf');
                doc.saveAs(ai, aiOptions());
                written.push(to.toLowerCase());
                r.saved = ai.fsName;
                r.fontsLeft = savedFonts(doc); r.checked = true;
                if (o.pdf) { savePdf(doc, pdf); r.pdf = pdf.fsName; }
            }
        } finally {
            // Back to the original with its live text, whatever happened above. It was saved before
            // the run started, so closing without saving loses nothing.
            if (copy && home) {
                doc.close(SaveOptions.DONOTSAVECHANGES);
                if (r.saved && o.openCopy) app.open(new File(r.saved));
                app.open(new File(home));
            }
        }
        return r;
    }

    // Copy mode answers with a question instead of running when live text could be lost:
    //   needSaveAs  never saved: the panel asks where, and sends saveTo {name: path}
    //   needSave    unsaved edits: the panel asks, and sends saveFirst
    //   needExists  the copy is already there: the panel asks, and sends exists 'replace' | 'number'
    function questions(docs, o) {
        var i, d, f, a = [], b = [], c = [], other = [], w;
        for (i = 0; i < docs.length; i++) {
            d = docs[i]; f = fileOf(d);
            if (!f) { if (!o.saveTo || !o.saveTo[d.name]) a.push(d.name); }
            else if (!d.saved) { if (!/\.ai$/i.test(f)) other.push(d.name); else if (!o.saveFirst) b.push(d.name); }
        }
        if (other.length) return { ok: false, error: 'Save ' + other.join(', ') + ' in Illustrator first: it has unsaved changes and is not an .ai file.' };
        if (a.length) return { ok: false, needSaveAs: a };
        if (b.length) return { ok: false, needSave: b };
        for (i = 0; i < docs.length; i++) {
            d = docs[i];
            if (!fileOf(d)) d.saveAs(new File(o.saveTo[d.name]), aiOptions());
            else if (!d.saved) d.save();
            w = target(d, o, []).ask;
            if (w) c.push(w);
        }
        return c.length ? { ok: false, needExists: c } : null;
    }

    function run(optsJson) {
        var keep = app.userInteractionLevel;
        fontOk = {};
        try {
            var o = parse(optsJson || '{}'), docs = [], out = [], i, ask, written = [], was, res;
            if (app.documents.length === 0) return json({ ok: false, error: 'Open a document first.' });
            o.suffix = o.suffix || '_outlined';
            if (o.scope === 'sel') {
                var sel = app.activeDocument.selection;
                if (!sel || !sel.length) return json({ ok: false, error: 'Nothing is selected. Select some objects, or choose Whole document.' });
            }
            was = app.activeDocument.name;
            if (o.scope === 'all') for (i = 0; i < app.documents.length; i++) docs.push(app.documents[i]);
            else docs.push(app.activeDocument);
            app.userInteractionLevel = UserInteractionLevel.DONTDISPLAYALERTS;
            if (o.mode === 'copy') {
                ask = questions(docs, o);
                if (ask) { app.userInteractionLevel = keep; return json(ask); }
            }
            for (i = 0; i < docs.length; i++) {
                app.activeDocument = docs[i];
                try { out.push(runDoc(docs[i], o, written)); } catch (e1) {
                    if (docs.length === 1) throw e1;
                    out.push({ name: 'File ' + (i + 1), error: String(e1.message || e1) });
                }
            }
            if (docs.length > 1) try { app.activeDocument = app.documents.getByName(was); } catch (e2) {}
            app.userInteractionLevel = keep;
            return json({ ok: true, docs: out });
        } catch (e) {
            app.userInteractionLevel = keep;
            return json({ ok: false, error: String(e.message || e) + (e.line ? ' (line ' + e.line + ')' : '') });
        }
    }

    return { version: VERSION, scan: scan, run: run };
})();
