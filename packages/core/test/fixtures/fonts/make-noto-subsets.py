"""Builds the small script test fonts in this folder (#303) from Noto fonts (SIL OFL 1.1, see OFL-Noto.txt).
Run: python3 make-noto-subsets.py <folder with the source fonts> <out-dir>. Needs fontTools and brotli.

Sources (downloaded 2026-12-17 from raw.githubusercontent.com):
  notofonts/notofonts.github.io main fonts/NotoSansArabic/hinted/ttf/NotoSansArabic-Regular.ttf  Version 2.013
  notofonts/notofonts.github.io main fonts/NotoSansHebrew/hinted/ttf/NotoSansHebrew-Regular.ttf  Version 3.001
  notofonts/noto-cjk main Sans/SubsetOTF/JP/NotoSansJP-Regular.otf                               Version 2.004
  notofonts/noto-cjk main Sans/SubsetOTF/SC/NotoSansSC-Regular.otf                               Version 2.004
  notofonts/noto-cjk main Sans/SubsetOTF/KR/NotoSansKR-Regular.otf                               Version 2.004

Each subset keeps only the characters of the test texts below (with every glyph and OpenType feature they need, so
Arabic joins and shapes as in the full font) and the name table. Family names are unchanged (Noto has no Reserved
Font Name). The texts are what the tests set; a test text with a character outside its font's list falls back."""
import sys
from fontTools import subset

TEXTS = {
    'NotoSansJP-Regular.otf': ('noto-sans-jp-subset.woff2', '𠮷野家の日本語の文章は単語の間に空白を入れないので、行の折り返しは文字と文字の間で起こります。「字幕」'),
    'NotoSansSC-Regular.otf': ('noto-sans-sc-subset.woff2', '中文文本可以在任意两个汉字之间换行，标点不能出现在行首。中文字幕'),
    'NotoSansKR-Regular.otf': ('noto-sans-kr-subset.woff2', '한국어 문장은 띄어쓰기로 단어를 나눕니다 자막'),
    'NotoSansArabic-Regular.ttf': ('noto-sans-arabic-subset.woff2', 'مرحبا بالعالم سعر هو دولار ترجمة ٠١٢٣٤٥٦٧٨٩،؟'),
    'NotoSansHebrew-Regular.ttf': ('noto-sans-hebrew-subset.woff2', 'שלום עולם גרסה של זמינה כתוביות'),
}

src, out = sys.argv[1], sys.argv[2]
for name, (target, text) in TEXTS.items():
    opts = subset.Options()
    opts.flavor = 'woff2'
    opts.layout_features = ['*']
    opts.name_IDs = ['*']
    opts.name_languages = ['*']
    opts.notdef_outline = True
    opts.hinting = False
    font = subset.load_font(f'{src}/{name}', opts)
    s = subset.Subsetter(opts)
    s.populate(text=text + ' ')
    s.subset(font)
    subset.save_font(font, f'{out}/{target}', opts)
    print(target)
    if target == 'noto-sans-jp-subset.woff2':
        # The same font with only its full-Unicode (format 12) character maps. libass 0.17.1 reads the first Microsoft
        # Unicode map of a font, the BMP-only one in most fonts, so it finds no character above U+FFFF (such as U+20BB7)
        # in the font above; in this one it does (#303, the burned-caption glyph test).
        font['cmap'].tables = [t for t in font['cmap'].tables if t.format == 12]
        subset.save_font(font, f'{out}/noto-sans-jp-subset-ucs4.woff2', opts)
        print('noto-sans-jp-subset-ucs4.woff2')
