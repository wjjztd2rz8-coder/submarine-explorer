"""Contact sheet of find-check.mjs output: mark, picture, phone picture per find.
python3 tools/playtest/find-sheet.py <dir> <out.jpg> <site>[/poi] ..."""
import glob, os, sys
from PIL import Image, ImageDraw
src, out, sites = sys.argv[1], sys.argv[2], sys.argv[3:]
names = []
for s in sites:
    site, _, poi = s.partition('/')
    names += sorted(f[:-4] for f in glob.glob(f'{src}/{site}__*{poi}.jpg') if not f.endswith(('__mark.jpg', '__p.jpg')))
W, H, P = 640, 360, 166
cols = 1 if len(names) < 3 else 2
sheet = Image.new('RGB', ((2 * W + P) * cols, (H + 16) * -(-len(names) // cols)))
d = ImageDraw.Draw(sheet)
for n, name in enumerate(names):
    x, y = (n % cols) * (2 * W + P), (n // cols) * (H + 16)
    d.text((x + 4, y + 2), os.path.basename(name), fill='white')
    for suffix, dx, w in (('__mark', 0, W), ('', W, W), ('__p', 2 * W, P)):
        f = f'{name}{suffix}.jpg'
        if os.path.exists(f): sheet.paste(Image.open(f).resize((w, H), Image.LANCZOS), (x + dx, y + 16))
sheet.save(out, quality=85)
