# Contributing

Bug reports and pull requests are welcome.

**Reporting a bug:** say which Illustrator version and system you use, which options were on, and
what «Last run» showed. Attach a small sample file if you can, never a client's file.

**Pull requests:** one change each, and say how you tested it. By sending one you agree to
license it under GPL-3.0-or-later.

- `host/index.jsx` must stay ES3 and ASCII only: no `JSON`, no array methods, no `let` or arrow functions.
- Illustrator 2021 runs Chromium 74: don't use `gap` in flex boxes in the panel's CSS.
- `package.json`, `CSXS/manifest.xml` and `host/index.jsx` must carry the same version.

## How it works

`doc.textFrames` lists every text frame, nested in groups and clipping masks included. For each
one the panel unlocks and shows its layer chain and parent groups (recording how they were),
calls `createOutline()`, gives the outline group the frame's own locked/hidden state, and at the
end restores everything in reverse order.

- **Symbols, envelopes**: a duplicate on a scratch layer is broken / released to see if text comes
  out. Only then is the real one taken apart, inside a temporary group that keeps its place in the
  stack. A symbol with several objects breaks into a *sublayer* on a layer but into a group in a
  group. Envelopes are `PluginItem`s; `Release Envelope` and `Expand Envelope` ignore the others.
- **Missing fonts**: `app.textFonts` lists missing fonts too, so `getByName()` finds them (1.0.0
  got this wrong). A missing font's family and style are made up from its PostScript name:
  `Foo-Bold` is family `Foo Bold`, style `Bold`; `FooMJ` has an empty style. Measured on 30.8.2
  (macOS); not checked on Windows.
- **Font check**: `doc.XMPString` (`stFnt:fontName`) is rewritten at every save and lists the fonts
  in use on the page, also where scripts can't look. An unused symbol in the panel doesn't count.
- **Original safe**: in copy mode the original is on disk, saved, before anything changes. Whatever
  happens, the changed window is closed without saving and the original is opened again.

Not reached: text in graphs, blends and opacity masks. The font check tells when some is left.

## Testing safely

Test on a document made for it, not on real work. «All open files» runs on everything open in
Illustrator. The panel's JavaScript reloads only when Illustrator restarts; `host/index.jsx`
reloads each time the panel opens.
