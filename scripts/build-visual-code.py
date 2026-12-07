#!/usr/bin/env python3
"""Build a compact, rounded coding variant of the bundled GobidGroup font."""
from pathlib import Path
from math import hypot
from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.transformPen import TransformPen

ROOT = Path(__file__).resolve().parents[1]

def rounded(operations, radius):
    result = []
    previous = None
    for index, (operator, points) in enumerate(operations):
        following = operations[index + 1] if index + 1 < len(operations) else None
        if operator == 'lineTo' and previous is not None and following and following[0] == 'lineTo':
            corner, end = points[0], following[1][0]
            incoming = (previous[0] - corner[0], previous[1] - corner[1])
            outgoing = (end[0] - corner[0], end[1] - corner[1])
            a, b = hypot(*incoming), hypot(*outgoing)
            cross = incoming[0] * outgoing[1] - incoming[1] * outgoing[0]
            if a and b and abs(cross) > 1:
                distance = min(radius, a * .22, b * .22)
                entry = (corner[0] + incoming[0] * distance/a, corner[1] + incoming[1] * distance/a)
                exit = (corner[0] + outgoing[0] * distance/b, corner[1] + outgoing[1] * distance/b)
                result.extend([('lineTo', (entry,)), ('qCurveTo', (corner, exit))])
            else:
                result.append((operator, points))
        else:
            result.append((operator, points))
        if operator in ('moveTo', 'lineTo', 'curveTo', 'qCurveTo') and points[-1] is not None:
            previous = points[-1]
        elif operator in ('closePath', 'endPath'):
            previous = None
    return result

for weight in ('Regular', 'Medium', 'SemiBold'):
    font = TTFont(ROOT / f'assets/fonts/GobidGroupTalosMonoXL-{weight}.ttf')
    glyphs = font.getGlyphSet()
    outlines = {}
    em = font['head'].unitsPerEm
    for name in font.getGlyphOrder():
        recording = DecomposingRecordingPen(glyphs)
        glyphs[name].draw(recording)
        pen = TTGlyphPen(None)
        transformed = TransformPen(pen, (.93, 0, 0, 1, 0, 0))
        for operator, points in rounded(recording.value, em * .018):
            getattr(transformed, operator)(*points)
        outlines[name] = pen.glyph()
    for name, glyph in outlines.items():
        font['glyf'][name] = glyph
        width, bearing = font['hmtx'].metrics[name]
        font['hmtx'].metrics[name] = (round(width * .93), round(bearing * .93))
    font['post'].isFixedPitch = 1
    family = 'GobidGroup Code Round'
    names = {1: family, 2: weight, 3: f'GobidGroupCodeRound-{weight}-1.000',
             4: f'{family} {weight}', 6: f'GobidGroupCodeRound-{weight}', 16: family, 17: weight}
    for name in font['name'].names:
        if name.nameID in names:
            name.string = names[name.nameID].encode(name.getEncoding())
    output = ROOT / f'assets/fonts/GobidGroupCodeRound-{weight}.ttf'
    font.save(output)
    checked = TTFont(output)
    assert checked['hmtx'].metrics['talos_openai_wide'][0] == checked['hmtx'].metrics['space'][0] * 2
    assert checked['name'].getDebugName(1) == family
    print(output.name)
