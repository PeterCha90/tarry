#!/usr/bin/env python3
"""Builds the title font: a small cut of Jua (배달의민족 주아체) holding only the glyphs our titles use.

The full font is 2.1 MB for 2,367 Hangul syllables; screen titles need a few dozen. So the apps ship a subset
(tens of KB) and nothing else:

    apps/mobile/assets/fonts/TarryTitle.ttf        loaded by src/theme/fonts.ts
    apps/pc/src/assets/fonts/TarryTitle.woff2      @font-face in src/styles/base.css
    apps/{mobile,pc}/.../titleGlyphs.ts            the characters the subset covers (used by code and tests)

The homepage has its own subset, cut from its headings (keys ending in `title` or `headline` in the copy files).
Its face is different: 눈누 기초고딕 (Noonnu Basic Gothic), not Jua.

    apps/web/public/fonts/TarryTitle.woff2         @font-face in src/app/globals.css
    apps/web/src/content/titleGlyphs.ts

Run it again whenever a title gains a character the subset lacks (the titleFont tests fail and say which):

    python3 scripts/build-title-font.py [--source path/to/Jua-Regular.ttf]
    python3 scripts/build-title-font.py --web-only [--web-source path/to/NoonnuBasicGothicRegular.woff2]

Needs `pip install fonttools brotli`. Without --source the font is downloaded from Google Fonts' repository
(SIL Open Font License 1.1, no reserved font name; the license text sits next to each output file).
Without --web-source the homepage font is downloaded from 눈누's own file host (free for personal and
commercial use, may be changed and passed on, may not be sold: https://noonnu.cc/font_page/1496).
"""
import argparse
import re
import sys
import tempfile
import urllib.request
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

REPO = Path(__file__).resolve().parent.parent
SOURCE_URL = 'https://github.com/google/fonts/raw/main/ofl/jua/Jua-Regular.ttf'
LICENSE_URL = 'https://github.com/google/fonts/raw/main/ofl/jua/OFL.txt'
WEB_SOURCE_URL = 'https://cdn.jsdelivr.net/gh/projectnoonnu/noon-2410@1.0/NoonnuBasicGothicRegular.woff2'
WEB_NOTICE = """The titles on this site are set in a small cut of 눈누 기초고딕 (Noonnu Basic Gothic),
made by 눈누 and 토끼네활자공장. The cut holds only the characters the headings use.

The font is free for personal and commercial use and may be changed and passed on.
The font itself may not be sold.

Source and full terms: https://noonnu.cc/font_page/1496
"""

# Files whose title strings decide the Hangul in the subset.
I18N = [
    REPO / 'apps/mobile/src/i18n/ko.ts',
    REPO / 'apps/mobile/src/i18n/en.ts',
    REPO / 'apps/pc/src/i18n/ko.ts',
    REPO / 'apps/pc/src/i18n/en.ts',
]
# The homepage copy: its headings decide the Hangul in the web subset.
WEB_COPY = [
    REPO / 'apps/web/src/content/copy.ko.ts',
    REPO / 'apps/web/src/content/copy.en.ts',
]
# Titles that are not in the i18n files: tab names, the default agent names, the notes conversation.
EXTRA = ['Todo', 'Bookmark', 'Calendar', '태리', 'Tarry', '보관소', 'Archive']
# Every title may use plain ASCII and a little punctuation.
ALWAYS = ''.join(chr(c) for c in range(0x20, 0x7F)) + '·…–—‘’“”'

FAMILY = 'Tarry Title'
POSTSCRIPT = 'TarryTitle-Regular'

LINE = re.compile(r"""^\s*(\w+)\s*:\s*(['"`])(.*)\2\s*,?\s*$""")
BLOCK = re.compile(r'^\s*(\w+)\s*:\s*\{\s*$')


def title_strings(path: Path) -> list[str]:
    """Values of keys ending in `title` (any case), plus everything in the `nav` block (the PC page titles)."""
    out, block = [], None
    for line in path.read_text(encoding='utf-8').splitlines():
        b = BLOCK.match(line)
        if b:
            block = b.group(1)
            continue
        m = LINE.match(line)
        if m and (m.group(1).lower().endswith('title') or block == 'nav'):
            out.append(m.group(3))
    return out


def heading_strings(path: Path) -> list[str]:
    """Values of keys ending in `title` or `headline` (any case), plus the brand name."""
    out = []
    for line in path.read_text(encoding='utf-8').splitlines():
        m = LINE.match(line)
        if m and (m.group(1).lower().endswith(('title', 'headline')) or m.group(1) == 'brand'):
            out.append(m.group(3))
    return out


def collect_web() -> str:
    chars = set(ALWAYS)
    for path in WEB_COPY:
        for s in heading_strings(path):
            chars.update(s)
    return ''.join(sorted(c for c in chars if c >= ' '))


def collect() -> str:
    chars = set(ALWAYS)
    for s in EXTRA:
        chars.update(s)
    for path in I18N:
        for s in title_strings(path):
            chars.update(s)
    # placeholders ({{name}}) and escapes add nothing harmful; control characters do not belong in a font
    return ''.join(sorted(c for c in chars if c >= ' '))


def fetch(url: str, to: Path) -> Path:
    print(f'downloading {url}')
    with urllib.request.urlopen(url, timeout=60) as r:  # noqa: S310 (fixed https URL above)
        to.write_bytes(r.read())
    return to


def build(source: Path, chars: str, out: Path, flavor: str | None, origin: str = 'Jua-Regular') -> list[str]:
    options = subset.Options()
    options.layout_features = ['*']
    options.hinting = False
    options.notdef_outline = True
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
    options.drop_tables += ['DSIG']
    options.flavor = flavor
    font = TTFont(source)
    cmap = font.getBestCmap()
    missing = [c for c in chars if ord(c) not in cmap]
    sub = subset.Subsetter(options)
    sub.populate(unicodes=[ord(c) for c in chars])
    sub.subset(font)
    # our own name, so it never collides with a full Jua installed on the machine
    for rec in font['name'].names:
        if rec.nameID == 1:
            rec.string = FAMILY
        elif rec.nameID == 4:
            rec.string = f'{FAMILY} Regular'
        elif rec.nameID == 6:
            rec.string = POSTSCRIPT
        elif rec.nameID == 3:
            rec.string = f'{POSTSCRIPT};subset of {origin}'
    out.parent.mkdir(parents=True, exist_ok=True)
    font.flavor = flavor
    font.save(out)
    return missing


def write_glyph_list(path: Path, chars: str, face: str = 'Jua') -> None:
    body = chars.replace('\\', '\\\\').replace("'", "\\'")
    path.write_text(
        '// Generated by scripts/build-title-font.py. Do not edit: run the script again.\n'
        f'/** Every character the title font (a subset of {face}) can draw. */\n'
        f"export const TITLE_GLYPHS = '{body}';\n",
        encoding='utf-8',
    )


def build_web(source: Path) -> tuple[Path, str, list[str]]:
    """The homepage cut: 눈누 기초고딕, only the characters of the headings."""
    chars = collect_web()
    web = REPO / 'apps/web/public/fonts/TarryTitle.woff2'
    missing = build(source, chars, web, 'woff2', 'NoonnuBasicGothic-Regular')
    covered = ''.join(c for c in chars if c not in missing)
    (web.parent / 'TarryTitle-LICENSE.txt').write_text(WEB_NOTICE, encoding='utf-8')
    write_glyph_list(REPO / 'apps/web/src/content/titleGlyphs.ts', covered, 'Noonnu Basic Gothic')
    return web, covered, missing


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--source', type=Path, help='Jua-Regular.ttf (downloaded when omitted)')
    ap.add_argument('--web-source', type=Path, help='NoonnuBasicGothicRegular.woff2 (downloaded when omitted)')
    ap.add_argument('--web-only', action='store_true', help='rebuild only the homepage font')
    args = ap.parse_args()

    with tempfile.TemporaryDirectory() as tmp:
        missing: list[str] = []
        if not args.web_only:
            source = args.source or fetch(SOURCE_URL, Path(tmp) / 'Jua-Regular.ttf')
            license_src = source.parent / 'OFL.txt'
            if not license_src.exists():
                license_src = fetch(LICENSE_URL, Path(tmp) / 'OFL.txt')
            license_text = license_src.read_text(encoding='utf-8')

            chars = collect()
            mobile = REPO / 'apps/mobile/assets/fonts/TarryTitle.ttf'
            pc = REPO / 'apps/pc/src/assets/fonts/TarryTitle.woff2'
            missing = build(source, chars, mobile, None)
            build(source, chars, pc, 'woff2')
            covered = ''.join(c for c in chars if c not in missing)
            for out in (mobile, pc):
                (out.parent / 'TarryTitle-OFL.txt').write_text(license_text, encoding='utf-8')
            write_glyph_list(REPO / 'apps/mobile/src/theme/titleGlyphs.ts', covered)
            write_glyph_list(REPO / 'apps/pc/src/styles/titleGlyphs.ts', covered)
            hangul = sum(1 for c in covered if '가' <= c <= '힣')
            print(f'{len(covered)} characters ({hangul} Hangul)')
            print(f'  {mobile.relative_to(REPO)}  {mobile.stat().st_size / 1024:.1f} KB')
            print(f'  {pc.relative_to(REPO)}  {pc.stat().st_size / 1024:.1f} KB')

        web_source = args.web_source or fetch(WEB_SOURCE_URL, Path(tmp) / 'NoonnuBasicGothicRegular.woff2')
        web, web_covered, web_missing = build_web(web_source)

    print(f'  {web.relative_to(REPO)}  {web.stat().st_size / 1024:.1f} KB ({len(web_covered)} characters)')
    if missing:
        print('not in Jua (these fall back to Pretendard): ' + ' '.join(sorted(set(missing))))
    if web_missing:
        print('not in Noonnu Basic Gothic (these fall back to Pretendard): ' + ' '.join(sorted(set(web_missing))))
    return 0


if __name__ == '__main__':
    sys.exit(main())
