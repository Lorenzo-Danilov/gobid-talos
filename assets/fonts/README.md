# Talos terminal font

GobidGroup Talos Mono XL preserves GobidGroup Grotesk Mono's ordinary glyphs and
metrics. It adds OpenAI and Anthropic marks from `assets/provider-icons`.

The icon pairs U+E000/U+E002 and U+E001/U+E002 form two-cell OpenType ligatures.
This keeps the marks proportional and large enough to read in the status line.
Enable the font's ligature feature in the terminal profile that uses it.

Regenerate with FontTools (build tooling only):

```
python3 scripts/build-terminal-icons.py BASE_FONT_DIRECTORY assets/fonts
```

The generated font is separate from the original GobidGroup font.

## GobidGroup Code Round

The current coding variant derives from the bundled GobidGroup Talos Mono XL.
It rounds consecutive straight contour corners with quadratic curves (up to
0.018 em), narrows glyphs and advances to 93%, and retains the original vertical
metrics. Provider ligatures remain exactly two cells wide. Talos Live uses
Regular at size 10. Windows recognizes this family as GobidGroup Code Round.

Generate with FontTools (development tooling only):

```
python3 scripts/build-visual-code.py
```

Install the generated fonts from `assets/fonts` with the operating system font manager.
