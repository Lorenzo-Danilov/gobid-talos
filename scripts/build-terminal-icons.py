#!/usr/bin/env python3
"""Build a separate Talos font with real provider marks. Requires FontTools (build only).
Usage: python3 scripts/build-terminal-icons.py BASE_FONT_DIR OUTPUT_DIR
The source font is preserved; Windows installation is a separate explicit step.
"""
import pathlib
import sys
import xml.etree.ElementTree as ET
from fontTools.ttLib import TTFont
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.svgLib.path import parse_path
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString

ROOT = pathlib.Path(__file__).resolve().parents[1]
ICONS = [(0xE000, 'openai'), (0xE001, 'anthropic')]
source, destination = map(pathlib.Path, sys.argv[1:3])
destination.mkdir(parents=True, exist_ok=True)
for weight in ['Regular', 'Medium', 'SemiBold']:
    font = TTFont(source / f'GobidGroupGroteskMono-{weight}.ttf')
    order = list(font.getGlyphOrder())
    advance = font['hmtx'].metrics['space'][0]
    size = advance * 0.92
    bottom = (font['hhea'].ascent + font['hhea'].descent - size) / 2
    for codepoint, name in ICONS:
        svg = ET.parse(ROOT / 'assets/provider-icons' / f'{name}.svg').getroot()
        x, y, width, height = map(float, svg.attrib['viewBox'].split())
        scale = size / max(width, height)
        pen = TTGlyphPen(font.getGlyphSet())
        transformed = TransformPen(Cu2QuPen(pen, max_err=0.5, reverse_direction=False),
                                   (scale, 0, 0, -scale, (advance-size)/2-x*scale, bottom+(height+y)*scale))
        for path in svg.iter('{http://www.w3.org/2000/svg}path'):
            parse_path(path.attrib['d'], transformed)
        glyph_name = f'talos_{name}'
        font['glyf'][glyph_name] = pen.glyph()
        font['hmtx'].metrics[glyph_name] = (advance, round((advance-size)/2))
        order.append(glyph_name)
        for cmap in font['cmap'].tables:
            if cmap.isUnicode(): cmap.cmap[codepoint] = glyph_name
    spacer = 'talos_icon_spacer'
    font['glyf'][spacer] = TTGlyphPen(font.getGlyphSet()).glyph()
    font['hmtx'].metrics[spacer] = (advance, 0)
    order.append(spacer)
    for cmap in font['cmap'].tables:
        if cmap.isUnicode(): cmap.cmap[0xE002] = spacer
    for _, name in ICONS:
        svg = ET.parse(ROOT / 'assets/provider-icons' / f'{name}.svg').getroot()
        x, y, width, height = map(float, svg.attrib['viewBox'].split())
        wide_size = min(advance * 1.7, (font['hhea'].ascent - font['hhea'].descent) * 0.9)
        scale = wide_size / max(width, height)
        bottom_wide = (font['hhea'].ascent + font['hhea'].descent - wide_size) / 2
        pen = TTGlyphPen(font.getGlyphSet())
        transformed = TransformPen(Cu2QuPen(pen, max_err=0.5),
          (scale, 0, 0, -scale, (2*advance-wide_size)/2-x*scale, bottom_wide+(height+y)*scale))
        for path in svg.iter('{http://www.w3.org/2000/svg}path'):
            parse_path(path.attrib['d'], transformed)
        glyph_name = f'talos_{name}_wide'
        font['glyf'][glyph_name] = pen.glyph()
        font['hmtx'].metrics[glyph_name] = (advance*2, round((2*advance-wide_size)/2))
        order.append(glyph_name)
    font.setGlyphOrder(order)
    addOpenTypeFeaturesFromString(font, 'languagesystem DFLT dflt; feature liga { '
      'sub talos_openai talos_icon_spacer by talos_openai_wide; '
      'sub talos_anthropic talos_icon_spacer by talos_anthropic_wide; } liga;')
    family = 'GobidGroup Talos Mono XL'
    names = {1: family, 2: weight, 3: f'{family}-{weight}-ProviderIcons1',
             4: f'{family} {weight}', 6: f'GobidGroupTalosMonoXL-{weight}', 16: family, 17: weight}
    for record in font['name'].names:
        if record.nameID in names:
            record.string = names[record.nameID].encode(record.getEncoding())
    target = destination / f'GobidGroupTalosMonoXL-{weight}.ttf'
    font.save(target)
    checked = TTFont(target)
    assert all(checked.getBestCmap()[code] == f'talos_{name}' for code, name in ICONS)
    assert all(checked['hmtx'].metrics[f'talos_{name}'][0] == advance for _, name in ICONS)
    print(target)
