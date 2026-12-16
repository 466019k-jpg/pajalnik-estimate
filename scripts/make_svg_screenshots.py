#!/usr/bin/env python3
"""Публикует PNG-скриншоты из docs/screenshots как SVG-обёртки со встроенным WebP.

Нужен Pillow: python3 -m pip install pillow
Запуск из корня проекта: python3 scripts/make_svg_screenshots.py
"""

from __future__ import annotations

import base64
import html
import io
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SCREENSHOTS = ROOT / "docs" / "screenshots"

# PNG-исходник, имя SVG-файла, ширина для README, качество WebP, подпись.
SETTINGS = [
    ("01-main.png", "01-main.svg", 900, 50, "Основной сценарий: смета мастерской «Паяльник» на 6 800 ₽"),
    ("02-validation.png", "02-validation.svg", 900, 50, "Ошибка JSON: прежний прайс и итог 6 800 ₽ сохраняются"),
    ("03-print.png", "03-print.svg", 900, 60, "Печатная версия сметы без элементов интерфейса"),
]


def build_svg(image: Image.Image, quality: int, title: str) -> str:
    buffer = io.BytesIO()
    image.save(buffer, "WEBP", quality=quality, method=6)
    data = base64.b64encode(buffer.getvalue()).decode("ascii")
    width, height = image.size
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" '
        f'viewBox="0 0 {width} {height}">\n'
        f"  <title>{html.escape(title)}</title>\n"
        f'  <image width="{width}" height="{height}" href="data:image/webp;base64,{data}"/>\n'
        "</svg>\n"
    )


def main() -> int:
    created = 0
    for png_name, svg_name, width, quality, title in SETTINGS:
        source = SCREENSHOTS / png_name
        if not source.exists():
            print(f"Пропуск: нет {source.relative_to(ROOT)} (сначала запустите scripts/e2e.mjs).")
            continue

        image = Image.open(source).convert("RGB")
        if image.width > width:
            image = image.resize(
                (width, round(image.height * width / image.width)),
                Image.Resampling.LANCZOS,
            )
        (SCREENSHOTS / svg_name).write_text(build_svg(image, quality, title), encoding="utf-8")
        print(f"Создан {svg_name}: {image.width}×{image.height}")
        created += 1

    if created == 0:
        print("Нечего публиковать.")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
