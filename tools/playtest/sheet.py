"""Contact sheets from reveal-sheet.mjs output.
python3 sheet.py <out.jpg> <dir>[,<dir2> for before/after] <site>[/poi] ..."""
import sys, json, os
from PIL import Image, ImageDraw
out, dirs, sites = sys.argv[1], sys.argv[2].split(','), sys.argv[3:]
rows = []
for s in sites:
    site, _, poi = s.partition('/')
    ids = [p['id'] for p in json.load(open(f'data/landmarks/{site}/pois.json'))['pois']]
    rows += [(site, i) for i in ids if not poi or i == poi or i.endswith(poi)]
H = 400; WL = int(H * 16 / 9); WP = int(H * 390 / 844)
if os.environ.get('LANDSCAPE'): WP = 0
cw = (WL + WP) * len(dirs); cols = (3 if not WP else 2) if len(dirs) == 1 and len(rows) > 1 else 1
sheet = Image.new('RGB', (cw * cols, (H + 18) * -(-len(rows) // cols)))
d = ImageDraw.Draw(sheet)
for n, (site, poi) in enumerate(rows):
    x0, y = (n % cols) * cw, (n // cols) * (H + 18)
    for k, dr in enumerate(dirs):
        x = x0 + k * (WL + WP)
        for suf, w in (('', WL), ('__p', WP)):
            if not w: continue
            f = f'{dr}/{site}__{poi}{suf}.jpg'
            if os.path.exists(f): sheet.paste(Image.open(f).resize((w, H), Image.LANCZOS), (x, y + 18))
            x += w
        d.text((x0 + k * (WL + WP) + 4, y + 3), f'{poi} {os.path.basename(dr)}', fill='white')
sheet.save(out, quality=88)
