from PIL import Image, ImageDraw, ImageFont

def _font(size):
    for name in ("segoeuib.ttf", "arialbd.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except Exception:
            pass
    return ImageFont.load_default()

def compose(A, B, out, label_a, label_b):
    H, gap, lh = 1400, 24, 44
    A = A.copy(); A.thumbnail((2200, H), Image.LANCZOS)
    B = B.copy(); B.thumbnail((2200, H), Image.LANCZOS)
    W = A.width + gap + B.width
    canvas = Image.new("RGB", (W, H + lh), (24, 24, 28))
    d = ImageDraw.Draw(canvas); f = _font(28)
    d.text((6, 8), label_a, font=f, fill=(120, 240, 210))
    d.text((A.width + gap + 6, 8), label_b, font=f, fill=(255, 205, 120))
    canvas.paste(A, (0, lh)); canvas.paste(B, (A.width + gap, lh))
    canvas.save(out, optimize=True)
    return out, canvas.size

if __name__ == "__main__":
    import sys
    argv = sys.argv[1:]
    if argv and argv[0] == "--selftest":
        A = Image.new("RGB", (720, 1280), (10, 150, 135))
        B = Image.new("RGB", (1280, 800), (20, 60, 120))
        out, size = compose(A, B, "compare-selftest.png", "RESULT", "REFERENCE")
        print("selftest ok ->", out, size); sys.exit(0)
    assert len(argv) >= 2, "usage: compare.py <result> <reference> [output]"
    out = argv[2] if len(argv) > 2 else "compare.png"
    a = Image.open(argv[0]).convert("RGB"); b = Image.open(argv[1]).convert("RGB")
    name = lambda p: p.replace("\\", "/").split("/")[-1]
    out, size = compose(a, b, out, "RESULT: " + name(argv[0]), "REFERENCE: " + name(argv[1]))
    print(out, size)