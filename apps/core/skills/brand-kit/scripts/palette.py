"""Picks video colours from a site's CSS and logo: primary = the most used saturated colour, accent = the next colour of a
clearly different hue, dark backgrounds derived from the primary, and a contrast-checked preview card."""
import colorsys


def _rgb(hexcode):
    return tuple(int(hexcode[i:i + 2], 16) / 255 for i in (1, 3, 5))


def _hex(rgb):
    return "#%02X%02X%02X" % tuple(max(0, min(255, round(c * 255))) for c in rgb)


def _hls(hexcode):
    return colorsys.rgb_to_hls(*_rgb(hexcode))


def is_brandish(hexcode):
    h, l, s = _hls(hexcode)
    return s > 0.35 and 0.18 < l < 0.82


def is_vivid(hexcode):
    """Accent must pop on dark and on brand backgrounds: saturated and mid-light, not pastel."""
    h, l, s = _hls(hexcode)
    return s > 0.55 and 0.32 < l < 0.68


def hue_gap(a, b):
    d = abs(_hls(a)[0] - _hls(b)[0])
    return min(d, 1 - d) * 360


def shade(hexcode, lightness, saturation=None):
    h, _, s = _hls(hexcode)
    return _hex(colorsys.hls_to_rgb(h, lightness, s if saturation is None else saturation))


def luminance(hexcode):
    def chan(c):
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (chan(c) for c in _rgb(hexcode))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a, b):
    la, lb = sorted((luminance(a), luminance(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def logo_colors(path, count=6):
    """Dominant opaque colours of the logo image (as #RRGGBB, most common first)."""
    from PIL import Image
    img = Image.open(path).convert("RGBA")
    img.thumbnail((160, 160))
    opaque = [px[:3] for px in img.getdata() if px[3] > 200]
    if not opaque:
        return []
    sample = Image.new("RGB", (len(opaque), 1))
    sample.putdata(opaque)
    quant = sample.quantize(colors=count)
    pal = quant.getpalette()
    ranked = sorted(quant.getcolors(), reverse=True)
    return ["#%02X%02X%02X" % tuple(pal[i * 3:i * 3 + 3]) for _, i in ranked]


def choose_colors(css_counts, named, logo, mode=None):
    """(colors for the video skills, palette, suggested style). Named CSS variables (--primary/--brand/--accent) win."""
    candidates = [c for c, _ in css_counts.most_common(60) if is_brandish(c)]
    candidates = [c for c in logo if is_brandish(c)] + candidates
    primary = next((v for k, v in named.items() if ("primary" in k or "brand" in k) and is_brandish(v)), None)
    primary = primary or (candidates[0] if candidates else "#2F6BFF")
    accent = next((v for k, v in named.items() if "accent" in k and is_vivid(v) and hue_gap(v, primary) > 35), None)
    accent = accent or next((c for c in candidates if is_vivid(c) and hue_gap(c, primary) > 40), None)
    # No second brand hue: a warm highlight reads well against both blue/green and dark backgrounds.
    accent = accent or ("#F5B700" if hue_gap("#F5B700", primary) > 40 else "#FF4F9A")
    colors = {"primary": primary, "accent": accent, "background": shade(primary, 0.09, 0.55), "background2": shade(primary, 0.2, 0.6),
              "text": "#FFFFFF", "muted": shade(primary, 0.8, 0.25)}
    if contrast(colors["accent"], colors["background"]) < 3:
        colors["accent"] = shade(accent, 0.62)
    bright = _hls(primary)[1] > 0.42 and contrast("#FFFFFF", primary) >= 3
    style = mode or ("scrapbook" if bright else "corporate")
    palette = list(dict.fromkeys([primary, accent] + candidates[:6]))
    return colors, palette, style


def preview_card(kit, logo, target):
    """A small card with logo, palette and both video styles' colours, for the user to approve the kit at a glance."""
    from PIL import Image, ImageDraw
    c = kit["colors"]
    card = Image.new("RGB", (1200, 630), c["background"])
    draw = ImageDraw.Draw(card)
    draw.rectangle((0, 0, 600, 630), fill=c["primary"])
    if logo:
        mark = Image.open(logo).convert("RGBA")
        mark.thumbnail((440, 200))
        plate = Image.new("RGBA", (mark.width + 60, mark.height + 60), (255, 255, 255, 255))
        plate.alpha_composite(mark, (30, 30))
        card.paste(plate, (300 - plate.width // 2, 200 - plate.height // 2), plate)
    for i, color in enumerate(kit["palette"][:6]):
        draw.rounded_rectangle((640 + (i % 3) * 180, 120 + (i // 3) * 200, 790 + (i % 3) * 180, 270 + (i // 3) * 200), radius=18, fill=color)
    draw.rounded_rectangle((60, 420, 540, 520), radius=50, fill=c["accent"])
    card.save(target)
