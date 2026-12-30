"""Utilidades S07 para UNYX Storage (parte 1: base, etiquetas, texturas).

No imprime ni persiste secretos. Las optimizaciones siempre las realiza la API
real (Sharp); Pillow/scikit-image solo generan fixtures y calculan métricas.
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import math
import mimetypes
import os
import platform
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Iterable

import cv2
import numpy as np
import psutil
import qrcode
import requests
from PIL import Image, ImageDraw, ImageFont, ImageOps
from skimage.metrics import peak_signal_noise_ratio, structural_similarity

MAX_IMAGE_PIXELS = 40_000_000
SYNTHETIC_VERSION = "s07-synthetic-v1"
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
FOLDER_CATEGORY = {
    "products": "product_image",
    "warehouse": "warehouse_evidence",
    "damages": "damage_evidence",
    "deliveries": "delivery_photo",
    "receipts": "payment_receipt",
    "signatures": "delivery_signature",
    "documents": "invoice",
    "invalid": "invalid",
}
DEFAULT_CROPS = {
    "label": [0.08, 0.08, 0.34, 0.26],
    "text": [0.10, 0.28, 0.34, 0.42],
    "texture": [0.38, 0.42, 0.62, 0.66],
    "edges": [0.20, 0.18, 0.46, 0.40],
    "dark": [0.64, 0.66, 0.92, 0.88],
}
MATRIX_PROFILES = {
    "product_image": (1920, 85),
    "warehouse_evidence": (1600, 85),
    "damage_evidence": (2400, 90),
    "delivery_photo": (1920, 90),
    "payment_receipt": (2400, 95),
}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def sanitize_value(value: Any) -> Any:
    if isinstance(value, dict):
        return {str(k): sanitize_value(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [sanitize_value(v) for v in value]
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating,)):
        value = float(value)
    if isinstance(value, (np.bool_,)):
        return bool(value)
    if isinstance(value, float) and not math.isfinite(value):
        return "inf" if value > 0 else ("-inf" if value < 0 else None)
    if isinstance(value, Path):
        return str(value)
    return value


def save_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(sanitize_value(payload), ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def save_csv(path: Path, rows: Iterable[dict[str, Any]], columns: list[str] | None = None) -> None:
    rows = list(rows)
    path.parent.mkdir(parents=True, exist_ok=True)
    if columns is None:
        columns = []
        for row in rows:
            for key in row.keys():
                if key not in columns:
                    columns.append(key)
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=columns, extrasaction="ignore")
        writer.writeheader()
        for row in rows:
            clean: dict[str, Any] = {}
            for key in columns:
                value = row.get(key)
                if isinstance(value, (list, dict)):
                    value = json.dumps(sanitize_value(value), ensure_ascii=False)
                elif isinstance(value, bool):
                    value = "true" if value else "false"
                elif value is None:
                    value = ""
                elif isinstance(value, float) and not math.isfinite(value):
                    value = "inf" if value > 0 else "-inf"
                clean[key] = value
            writer.writerow(clean)


def summarize_times(values: Iterable[float]) -> dict[str, Any]:
    vals = sorted(float(v) for v in values if v is not None and math.isfinite(float(v)))
    sample = len(vals)
    if sample == 0:
        return {"samples": 0, "min_ms": None, "median_ms": None, "mean_ms": None, "max_ms": None, "p95_ms": None, "p95_note": "no samples"}
    p95 = None
    if sample >= 20:
        idx = min(sample - 1, math.ceil(0.95 * sample) - 1)
        p95 = round(vals[idx], 3)
    return {
        "samples": sample,
        "min_ms": round(vals[0], 3),
        "median_ms": round(float(np.median(vals)), 3),
        "mean_ms": round(float(np.mean(vals)), 3),
        "max_ms": round(vals[-1], 3),
        "p95_ms": p95,
        "p95_note": "ok" if p95 is not None else "muestra < 20; P95 no representativo",
    }


def font(size: int, bold: bool = False):
    candidates = [
        r"C:\Windows\Fonts\arialbd.ttf" if bold else r"C:\Windows\Fonts\arial.ttf",
        r"C:\Windows\Fonts\consola.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for candidate in candidates:
        try:
            return ImageFont.truetype(candidate, size)
        except Exception:
            continue
    try:
        return ImageFont.load_default(size=size)
    except Exception:
        return ImageFont.load_default()


def make_qr_image(payload: str, size: int) -> Image.Image:
    qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=10, border=2)
    qr.add_data(payload)
    qr.make(fit=True)
    img = qr.make_image(fill_color="black", back_color="white").convert("RGB")
    return img.resize((size, size), Image.Resampling.NEAREST)


def draw_text_block(draw: ImageDraw.ImageDraw, x: int, y: int, lines: list[tuple[str, int, bool]], fill=(18, 24, 38), spacing: float = 1.25) -> int:
    cur_y = y
    for text, size, bold in lines:
        draw.text((x, cur_y), text, font=font(size, bold), fill=fill)
        cur_y += int(size * spacing)
    return cur_y


def draw_label(image: Image.Image, box: tuple[float, float, float, float], qr_payload: str | None, lines: list[tuple[str, float, bool]], seed: int) -> dict[str, list[float]]:
    """Dibuja etiqueta blanca con QR y texto; devuelve regiones normalizadas."""
    w, h = image.size
    x0, y0, x1, y1 = int(box[0] * w), int(box[1] * h), int(box[2] * w), int(box[3] * h)
    draw = ImageDraw.Draw(image)
    radius = max(12, int(min(x1 - x0, y1 - y0) * 0.04))
    draw.rounded_rectangle((x0, y0, x1, y1), radius=radius, fill=(248, 247, 242), outline=(20, 26, 40), width=max(4, int(min(w, h) * 0.004)))
    label_w, label_h = x1 - x0, y1 - y0
    qr_box = None
    text_area = (x0 + int(label_w * 0.04), y0 + int(label_h * 0.05), x1 - int(label_w * 0.04), y1 - int(label_h * 0.05))
    if qr_payload:
        qr_size = max(120, int(min(label_h * 0.62, label_w * 0.40)))
        qr_img = make_qr_image(qr_payload, qr_size)
        qx = x1 - qr_size - int(label_w * 0.05)
        qy = y0 + (label_h - qr_size) // 2
        text_area = (x0 + int(label_w * 0.05), y0 + int(label_h * 0.05), qx - int(label_w * 0.04), y1 - int(label_h * 0.05))
        image.paste(qr_img, (qx, qy))
        qr_box = [qx / w, qy / h, (qx + qr_size) / w, (qy + qr_size) / h]
        draw.rectangle((qx - 2, qy - 2, qx + qr_size + 1, qy + qr_size + 1), outline=(20, 26, 40), width=2)
    tx0, ty0, tx1, ty1 = text_area
    rendered: list[tuple[str, int, bool]] = [(text, max(12, int(label_h * rel)), bold) for text, rel, bold in lines]
    available_w = max(40, tx1 - tx0)
    for _ in range(10):
        if all(ImageDraw.Draw(image).textlength(text, font=font(px, bold)) <= available_w for text, px, bold in rendered):
            break
        rendered = [(text, max(9, int(px * 0.88)), bold) for text, px, bold in rendered]
    block_h = sum(int(px * 1.22) for _, px, _ in rendered)
    ty = max(ty0, ty0 + max(0, (ty1 - ty0 - block_h) // 2))
    end_y = draw_text_block(draw, tx0, ty, rendered)
    regions = {
        "label": [x0 / w, y0 / h, x1 / w, y1 / h],
        "text": [tx0 / w, max(0.0, (ty - h * 0.01) / h), tx1 / w, min(1.0, (end_y + h * 0.01) / h)],
    }
    if qr_box:
        regions["qr"] = qr_box
    return regions


def texture_base(width: int, height: int, seed: int, tint: tuple[int, int, int]) -> Image.Image:
    rng = np.random.default_rng(seed)
    output = np.empty((height, width, 3), dtype=np.uint8)
    tr, tg, tb = tint
    for y0 in range(0, height, 192):
        y1 = min(height, y0 + 192)
        yy = (np.arange(y0, y1, dtype=np.float32) / max(1, height - 1))[:, None]
        xx = (np.arange(width, dtype=np.float32) / max(1, width - 1))[None, :]
        wave1 = 14.0 * np.sin(xx * 43.0 + yy * 17.0)
        wave2 = 10.0 * np.sin(xx * 91.0 - yy * 57.0)
        weave = 8.0 * np.sin(xx * 420.0) * np.sin(yy * 380.0)
        r = tr + 58.0 * xx + 26.0 * yy + wave1 + weave
        g = tg + 42.0 * yy + 34.0 * (1.0 - xx) + wave2 + weave
        b = tb + 36.0 * (1.0 - yy) + 28.0 * xx - wave1 * 0.5
        noise = rng.normal(0.0, 9.0, (y1 - y0, width, 3)).astype(np.float32)
        block = np.stack([r, g, b], axis=-1)
        output[y0:y1] = np.clip(block + noise, 0, 255).astype(np.uint8)
    return Image.fromarray(output, "RGB")


def add_fine_lines(image: Image.Image, seed: int, count: int, box: tuple[float, float, float, float] | None = None, dark: bool = False) -> None:
    rng = np.random.default_rng(seed)
    w, h = image.size
    draw = ImageDraw.Draw(image)
    bx0, by0, bx1, by1 = box or (0.0, 0.0, 1.0, 1.0)
    for _ in range(count):
        x, y = rng.uniform(bx0, bx1) * w, rng.uniform(by0, by1) * h
        length = rng.uniform(0.01, 0.07) * min(w, h)
        angle = rng.uniform(0, math.pi)
        dx, dy = math.cos(angle) * length, math.sin(angle) * length
        color = (int(rng.integers(5, 55)), int(rng.integers(5, 55)), int(rng.integers(5, 65))) if dark else (int(rng.integers(150, 255)), int(rng.integers(150, 255)), int(rng.integers(150, 255)))
        draw.line([(x, y), (x + dx, y + dy)], fill=color, width=int(rng.integers(1, 4)))


def gen_product_chair(path: Path) -> dict[str, Any]:
    w, h = 3200, 2400
    img = texture_base(w, h, 7101, (96, 104, 128))
    draw = ImageDraw.Draw(img)
    draw.rectangle((0, int(h * 0.66), w, h), fill=(125, 92, 62))
    for index in range(16):
        y = int(h * 0.66 + (h * 0.34) * index / 16)
        draw.line([(0, y), (w, y)], fill=(88, 62, 42), width=4)
    add_fine_lines(img, 7102, 2200, (0.0, 0.66, 1.0, 1.0), dark=True)
    draw.ellipse((int(w * 0.12), int(h * 0.70), int(w * 0.62), int(h * 0.84)), fill=(28, 26, 30))
    draw.rounded_rectangle((int(w * 0.18), int(h * 0.17), int(w * 0.55), int(h * 0.57)), radius=70, fill=(46, 92, 150), outline=(18, 28, 46), width=18)
    draw.rounded_rectangle((int(w * 0.145), int(h * 0.53), int(w * 0.585), int(h * 0.67)), radius=48, fill=(56, 108, 168), outline=(18, 28, 46), width=18)
    for leg_x in (0.19, 0.52):
        draw.rectangle((int(w * leg_x), int(h * 0.65), int(w * (leg_x + 0.035)), int(h * 0.80)), fill=(36, 38, 44))
    draw.arc((int(w * 0.22), int(h * 0.22), int(w * 0.52), int(h * 0.54)), 200, 340, fill=(126, 170, 220), width=14)
    add_fine_lines(img, 7103, 1800, (0.18, 0.17, 0.55, 0.67), dark=False)
    add_fine_lines(img, 7104, 1400, (0.18, 0.17, 0.55, 0.67), dark=True)
    payload = "ALTOSA|SKU=SILLA-EJ-01|LOT=S07-A"
    regions = draw_label(
        img, (0.60, 0.07, 0.96, 0.45), payload,
        [("ALTOSA", 0.16, True), ("SILLA EJECUTIVA", 0.11, True), ("SKU: SILLA-EJ-01", 0.085, False),
         ("SERIE: SN-2026-000123", 0.075, False), ("BODEGA: GYE-MATRIZ", 0.065, False),
         ("DOC FICTICIO S07 - ETIQUETA DE PRUEBA", 0.045, False)], 7110,
    )
    regions.update({"texture": [0.20, 0.20, 0.36, 0.34], "edges": [0.17, 0.16, 0.35, 0.34], "dark": [0.55, 0.66, 0.85, 0.82]})
    img.save(path, "JPEG", quality=92)
    return {"expected_qr": payload, "crop_regions": regions, "description": "Producto sintético con etiqueta, SKU, serie, texto pequeño y QR."}


def gen_product_laptop(path: Path) -> dict[str, Any]:
    w, h = 2400, 1800
    img = texture_base(w, h, 7201, (42, 46, 58))
    draw = ImageDraw.Draw(img)
    draw.rectangle((0, int(h * 0.68), w, h), fill=(28, 34, 48))
    draw.polygon([(int(w * 0.24), int(h * 0.22)), (int(w * 0.76), int(h * 0.22)), (int(w * 0.86), int(h * 0.63)), (int(w * 0.14), int(h * 0.63))], fill=(34, 40, 52), outline=(190, 198, 212))
    draw.polygon([(int(w * 0.28), int(h * 0.26)), (int(w * 0.72), int(h * 0.26)), (int(w * 0.79), int(h * 0.57)), (int(w * 0.21), int(h * 0.57))], fill=(30, 86, 160))
    draw.polygon([(int(w * 0.14), int(h * 0.63)), (int(w * 0.86), int(h * 0.63)), (int(w * 0.92), int(h * 0.78)), (int(w * 0.08), int(h * 0.78))], fill=(166, 172, 184), outline=(55, 62, 76))
    for row in range(4):
        for col in range(11):
            x0, y0 = int(w * (0.16 + col * 0.06)), int(h * (0.66 + row * 0.028))
            draw.rectangle((x0, y0, x0 + int(w * 0.045), y0 + int(h * 0.017)), fill=(62, 68, 82))
    add_fine_lines(img, 7202, 1800, (0.28, 0.26, 0.72, 0.57), dark=False)
    payload = "ALTOSA|SKU=LAP-PRO-14|SERIE=SN-8841002"
    regions = draw_label(
        img, (0.64, 0.06, 0.95, 0.30), payload,
        [("ALTOSA", 0.17, True), ("LAPTOP PRO 14", 0.12, True), ("SKU: LAP-PRO-14", 0.08, False),
         ("SERIE: SN-8841002", 0.07, False), ("DOC FICTICIO S07", 0.05, False)], 7210,
    )
    regions.update({"texture": [0.30, 0.28, 0.48, 0.44], "edges": [0.14, 0.60, 0.38, 0.80], "dark": [0.65, 0.75, 0.92, 0.92]})
    img.save(path, "JPEG", quality=92)
    return {"expected_qr": payload, "crop_regions": regions, "description": "Producto sintético con pantalla, teclado y etiqueta."}


def gen_product_small(path: Path) -> dict[str, Any]:
    w, h = 900, 700
    img = texture_base(w, h, 7301, (130, 136, 150))
    draw = ImageDraw.Draw(img)
    draw.rectangle((int(w * 0.16), int(h * 0.18), int(w * 0.62), int(h * 0.80)), fill=(176, 142, 98), outline=(54, 40, 26), width=10)
    draw.line([(int(w * 0.39), int(h * 0.18)), (int(w * 0.39), int(h * 0.80))], fill=(96, 72, 46), width=8)
    payload = "ALTOSA|SKU=CAJA-CHICA-01"
    regions = draw_label(img, (0.48, 0.16, 0.90, 0.62), payload, [("CAJA CHICA", 0.15, True), ("SKU: CAJA-CHICA-01", 0.085, False), ("DOC FICTICIO S07", 0.06, False)], 7310)
    regions.update({"texture": [0.18, 0.22, 0.36, 0.46], "edges": [0.14, 0.16, 0.38, 0.40], "dark": [0.68, 0.66, 0.90, 0.88]})
    img.save(path, "JPEG", quality=92)
    return {"expected_qr": payload, "crop_regions": regions, "description": "Imagen pequeña 900x700 para verificar que no se amplía."}


def gen_warehouse(path: Path) -> dict[str, Any]:
    w, h = 2000, 1500
    img = texture_base(w, h, 7401, (58, 68, 84))
    draw = ImageDraw.Draw(img)
    for shelf_y in (0.20, 0.50, 0.80):
        draw.rectangle((0, int(h * (shelf_y - 0.025)), w, int(h * (shelf_y + 0.025))), fill=(28, 32, 42))
    rng = np.random.default_rng(7402)
    for shelf_top in (0.04, 0.28, 0.58):
        x = int(w * 0.02)
        while x < int(w * 0.48):
            bw, bh = int(w * rng.uniform(0.10, 0.16)), int(h * rng.uniform(0.16, 0.22))
            y0 = int(h * shelf_top + (h * 0.22 - bh))
            color = (int(rng.integers(120, 185)), int(rng.integers(88, 140)), int(rng.integers(52, 92)))
            draw.rectangle((x, y0, x + bw, y0 + bh), fill=color, outline=(44, 32, 22), width=6)
            draw.line([(x + bw // 2, y0), (x + bw // 2, y0 + bh)], fill=(98, 72, 46), width=5)
            draw.rectangle((x + int(bw * 0.18), y0 + int(bh * 0.30), x + int(bw * 0.82), y0 + int(bh * 0.62)), fill=(238, 234, 220))
            draw_text_block(draw, x + int(bw * 0.22), y0 + int(bh * 0.34), [("SKU", max(11, int(bh * 0.10)), True), ("CAJA", max(10, int(bh * 0.08)), False)], spacing=1.1)
            x += bw + int(w * rng.uniform(0.015, 0.03))
    add_fine_lines(img, 7403, 1400, (0.0, 0.05, 1.0, 0.95), dark=False)
    add_fine_lines(img, 7404, 1200, (0.0, 0.05, 1.0, 0.95), dark=True)
    payload = "ALTOSA|UBIC=EST-A3|SKU=CAJA-045|LOTE=2026-12"
    regions = draw_label(
        img, (0.49, 0.22, 0.97, 0.76), payload,
        [("INVENTARIO ALTOSA", 0.14, True), ("UBICACION: EST-A3", 0.11, True), ("SKU: CAJA-045", 0.095, False),
         ("LOTE: 2026-12", 0.085, False), ("PASILLO 04 / NIVEL 02", 0.065, False),
         ("DOC FICTICIO S07 - ETIQUETA DE PRUEBA", 0.045, False)], 7410,
    )
    regions.update({"texture": [0.04, 0.06, 0.26, 0.20], "edges": [0.02, 0.27, 0.24, 0.48], "dark": [0.02, 0.76, 0.30, 0.96]})
    img.save(path, "JPEG", quality=91)
    return {"expected_qr": payload, "crop_regions": regions, "description": "Bodega sintética con estantes, cajas, etiquetas de ubicación y QR."}


def gen_damage(path: Path) -> dict[str, Any]:
    w, h = 3000, 2000
    img = texture_base(w, h, 7501, (94, 108, 126))
    draw = ImageDraw.Draw(img)
    draw.ellipse((-int(w * 0.18), int(h * 0.10), int(w * 0.82), int(h * 0.95)), fill=(118, 132, 150), outline=(42, 50, 64), width=16)
    draw.ellipse((int(w * 0.05), int(h * 0.25), int(w * 0.55), int(h * 0.72)), fill=(92, 106, 126))
    draw.rectangle((int(w * 0.58), 0, w, h), fill=(30, 34, 44))
    rng = np.random.default_rng(7502)
    for _ in range(140):
        x, y = rng.uniform(0.16, 0.66) * w, rng.uniform(0.20, 0.80) * h
        length, ang = rng.uniform(0.03, 0.18) * w, rng.uniform(-0.5, 0.5)
        draw.line([(x, y), (x + math.cos(ang) * length, y + math.sin(ang) * length)], fill=(230, 232, 238), width=int(rng.integers(2, 8)))
    for _ in range(12):
        x, y = rng.uniform(0.24, 0.58) * w, rng.uniform(0.26, 0.72) * h
        for _step in range(10):
            nx, ny = x + rng.uniform(-0.03, 0.03) * w, y + rng.uniform(0.01, 0.04) * h
            draw.line([(x, y), (nx, ny)], fill=(12, 14, 20), width=int(rng.integers(3, 8)))
            x, y = nx, ny
    add_fine_lines(img, 7503, 1800, (0.15, 0.18, 0.66, 0.82), dark=True)
    regions = draw_label(
        img, (0.05, 0.07, 0.40, 0.26), None,
        [("EVIDENCIA DE DANO", 0.15, True), ("REF: DMG-2026-002", 0.095, False),
         ("DOC FICTICIO S07", 0.07, False), ("INSPECCION VISUAL REQUERIDA", 0.05, False)], 7510,
    )
    regions.update({"scratches": [0.22, 0.30, 0.42, 0.48], "cracks": [0.34, 0.42, 0.56, 0.66], "texture": [0.18, 0.52, 0.42, 0.74], "edges": [0.12, 0.12, 0.36, 0.36], "dark": [0.64, 0.62, 0.94, 0.92]})
    img.save(path, "JPEG", quality=92)
    return {"expected_qr": None, "crop_regions": regions, "description": "Evidencia sintética con rayones, fisuras, textura y zona oscura."}


def gen_delivery(path: Path) -> dict[str, Any]:
    w, h = 2400, 1800
    img = texture_base(w, h, 7601, (112, 128, 150))
    draw = ImageDraw.Draw(img)
    draw.rectangle((0, int(h * 0.64), w, h), fill=(76, 82, 84))
    draw.rectangle((0, 0, w, int(h * 0.18)), fill=(160, 172, 190))
    draw.rectangle((int(w * 0.12), int(h * 0.34), int(w * 0.46), int(h * 0.78)), fill=(168, 132, 92), outline=(42, 32, 22), width=12)
    draw.rectangle((int(w * 0.45), int(h * 0.48), int(w * 0.72), int(h * 0.80)), fill=(182, 146, 104), outline=(42, 32, 22), width=12)
    draw.line([(int(w * 0.29), int(h * 0.34)), (int(w * 0.29), int(h * 0.78))], fill=(106, 78, 48), width=12)
    draw.polygon([(int(w * 0.55), int(h * 0.48)), (int(w * 0.62), int(h * 0.34)), (int(w * 0.72), int(h * 0.48))], fill=(138, 108, 74), outline=(42, 32, 22))
    add_fine_lines(img, 7602, 1500, (0.10, 0.30, 0.75, 0.82), dark=False)
    add_fine_lines(img, 7603, 1200, (0.10, 0.30, 0.75, 0.82), dark=True)
    regions = draw_label(
        img, (0.58, 0.06, 0.95, 0.43), None,
        [("ENTREGA", 0.16, True), ("GUIA: ENT-S07-0001", 0.10, False), ("DESTINO: BODEGA GYE", 0.085, False),
         ("RECEPCION VISUAL", 0.06, False), ("DOC FICTICIO S07", 0.05, False)], 7610,
    )
    regions.update({"texture": [0.16, 0.42, 0.38, 0.66], "edges": [0.10, 0.32, 0.34, 0.56], "dark": [0.72, 0.66, 0.96, 0.92]})
    img.save(path, "JPEG", quality=92)
    return {"expected_qr": None, "crop_regions": regions, "description": "Entrega sintética con bultos, etiqueta y evidencia visual."}


def gen_delivery_orientation(path: Path) -> dict[str, Any]:
    w, h = 1600, 1200
    img = texture_base(w, h, 7701, (102, 118, 138))
    draw = ImageDraw.Draw(img)
    draw.rectangle((int(w * 0.1), int(h * 0.25), int(w * 0.45), int(h * 0.78)), fill=(176, 140, 96), outline=(42, 32, 22), width=10)
    regions = draw_label(
        img, (0.50, 0.14, 0.94, 0.56), None,
        [("ORIENTACION EXIF 6", 0.13, True), ("DOC FICTICIO S07", 0.085, False),
         ("PRUEBA DE ROTACION", 0.07, False), ("TEXTO PEQUENO 1234567890", 0.05, False)], 7710,
    )
    regions.update({"texture": [0.12, 0.30, 0.38, 0.60], "edges": [0.08, 0.22, 0.34, 0.50], "dark": [0.66, 0.64, 0.94, 0.94]})
    exif = Image.Exif()
    exif[0x0112] = 6
    img.save(path, "JPEG", quality=91, exif=exif)
    return {"expected_qr": None, "crop_regions": regions, "description": "Evidencia sintética con orientación EXIF 6 (1600x1200 almacenado -> 1200x1600 mostrado)."}


def gen_receipt(path: Path) -> dict[str, Any]:
    w, h = 1600, 2400
    img = texture_base(w, h, 7801, (196, 198, 202))
    rng = np.random.default_rng(7802)
    px0, py0, px1, py1 = int(w * 0.08), int(h * 0.04), int(w * 0.92), int(h * 0.96)
    draw = ImageDraw.Draw(img)
    draw.rectangle((px0, py0, px1, py1), fill=(250, 249, 245), outline=(148, 150, 156), width=10)
    paper = np.asarray(img.crop((px0 + 8, py0 + 8, px1 - 8, py1 - 8))).astype(np.int16)
    paper_noise = rng.normal(0, 3.5, paper.shape).astype(np.int16)
    paper = np.clip(paper + paper_noise, 0, 255).astype(np.uint8)
    img.paste(Image.fromarray(paper, "RGB"), (px0 + 8, py0 + 8))
    x, y = int(w * 0.12), int(h * 0.07)
    y = draw_text_block(draw, x, y, [
        ("DOCUMENTO FICTICIO S07", 0.070, True), ("ALTOSA DEMO S.A.", 0.055, True),
        ("RUC: 0000000000001", 0.038, False), ("FACTURA FICTICIA: FAC-S07-0007", 0.040, True),
        ("FECHA: 2026-12-29  BODEGA: GYE-MATRIZ", 0.032, False),
    ], spacing=1.35)
    draw.line((x, y, int(w * 0.88), y), fill=(60, 62, 70), width=4)
    y += int(h * 0.018)
    items = [("SILLA EJECUTIVA ALTOSA", "1", "128.50"), ("CAJA DE EMBALAJE", "2", "6.40"), ("FLETE URBANO", "1", "18.00"), ("SERVICIO DE ENTREGA", "1", "12.75"), ("EMPACADO ESPECIAL", "1", "4.25"), ("DESCUENTO FICTICIO", "-", "-0.00")]
    for idx, (desc, qty, total) in enumerate(items):
        y = draw_text_block(draw, x, y, [(f"{idx + 1:02d}  {desc}", 0.034, False), (f"    CANT: {qty}   TOTAL: USD {total}", 0.028, False)], spacing=1.28)
        y += int(h * 0.009)
    draw.line((x, y, int(w * 0.88), y), fill=(60, 62, 70), width=4)
    y += int(h * 0.016)
    y = draw_text_block(draw, x, y, [
        ("TOTAL: USD 180.15", 0.050, True), ("FORMA DE PAGO: EFECTIVO FICTICIO", 0.032, False),
        ("ESTE DOCUMENTO NO TIENE VALIDEZ TRIBUTARIA", 0.027, False), ("RECEPTOR: CLIENTE DE PRUEBA S07", 0.027, False),
        ("OBSERVACIONES: TEXTO PEQUENO DE PRUEBA PARA", 0.022, False), ("EVALUAR LEGIBILIDAD VISUAL DESPUES DE WEBP", 0.022, False),
    ], spacing=1.35)
    payload = "ALTOSA|DOC=FAC-S07-0007|TOTAL=128.50"
    qr_size = 300
    qr_img = make_qr_image(payload, qr_size)
    qx, qy = int(w * 0.58), int(h * 0.80)
    img.paste(qr_img, (qx, qy))
    draw.rectangle((qx - 2, qy - 2, qx + qr_size + 1, qy + qr_size + 1), outline=(20, 26, 40), width=2)
    draw_text_block(draw, int(w * 0.12), qy + 40, [("QR FICTICIO DE PRUEBA", 0.032, True), (payload, 0.024, False)], spacing=1.3)
    regions = {"label": [x / w, int(h * 0.06) / h, int(w * 0.88) / w, int(h * 0.30) / h], "text": [int(w * 0.10) / w, int(h * 0.36) / h, int(w * 0.90) / w, int(h * 0.76) / h], "qr": [qx / w, qy / h, (qx + qr_size) / w, (qy + qr_size) / h], "texture": [x / w, int(h * 0.30) / h, int(w * 0.50) / w, int(h * 0.60) / h], "edges": [0.04, 0.02, 0.30, 0.30], "dark": [0.66, 0.82, 0.94, 0.98]}
    img.save(path, "JPEG", quality=92)
    return {"expected_qr": payload, "crop_regions": regions, "description": "Comprobante ficticio con texto pequeño y QR; sin datos personales reales."}


def gen_signature(path: Path, width: int, height: int, seed: int) -> dict[str, Any]:
    img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    rng = np.random.default_rng(seed)
    base_y = height * 0.56
    points = []
    for i in range(220):
        t = i / 219.0
        x = width * (0.08 + 0.84 * t)
        y = base_y + math.sin(t * math.pi * 8.0 + 0.4) * height * 0.16 * math.sin(t * math.pi) + rng.normal(0, height * 0.015)
        points.append((x, y))
    for stroke in range(3):
        offset = stroke * height * 0.03
        pts = [(x, y + offset * math.sin(i / 12.0)) for i, (x, y) in enumerate(points)]
        draw.line(pts, fill=(12, 32, 96, 225), width=max(6, int(height * 0.018)), joint="curve")
    draw.arc((int(width * 0.28), int(height * 0.18), int(width * 0.62), int(height * 0.52)), 200, 520, fill=(12, 32, 96, 190), width=max(5, int(height * 0.015)))
    draw.ellipse((int(width * 0.72), int(height * 0.22), int(width * 0.80), int(height * 0.30)), outline=(150, 40, 46, 210), width=max(4, int(height * 0.012)))
    img.save(path, "PNG")
    regions = {"label": [0.10, 0.16, 0.46, 0.44], "texture": [0.20, 0.38, 0.60, 0.66], "edges": [0.08, 0.36, 0.40, 0.66], "dark": [0.62, 0.26, 0.86, 0.56], "text": [0.08, 0.46, 0.68, 0.72]}
    return {"expected_qr": None, "crop_regions": regions, "description": "Firma sintética RGBA con canal alfa para validar lossless."}


def make_pdf(lines: list[str]) -> bytes:
    def esc(text: str) -> str:
        return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    content = ["BT", "/F1 11 Tf", "50 760 Td", "14 TL"]
    for index, line in enumerate(lines):
        content.append(f"({esc(line)}) Tj" if index == 0 else f"T* ({esc(line)}) Tj")
    content.append("ET")
    stream = "\n".join(content).encode("latin-1", errors="replace")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    pdf = b"%PDF-1.4\n"
    offsets = []
    for index, obj in enumerate(objects, start=1):
        offsets.append(len(pdf))
        pdf += f"{index} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(pdf)
    pdf += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    for offset in offsets:
        pdf += f"{offset:010d} 00000 n \n".encode()
    pdf += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return pdf


def gen_document_image(path: Path, kind: str) -> dict[str, Any]:
    w, h = (1800, 1200) if kind == "technical" else (1600, 1200)
    img = texture_base(w, h, 7900 + {"technical": 11, "catalog": 22, "general": 33}[kind], (186, 190, 198))
    draw = ImageDraw.Draw(img)
    draw.rectangle((int(w * 0.05), int(h * 0.05), int(w * 0.95), int(h * 0.95)), fill=(250, 249, 245), outline=(88, 92, 102), width=8)
    if kind == "technical":
        title = "FICHA TECNICA FICTICIA S07"
        lines = ["Modelo: SILLA-EJ-01 | Material: tela tecnica y estructura metalica", "Dimensiones: 64 x 62 x 118 cm | Peso maximo: 120 kg", "Cuidados: limpiar con pano humedo; evitar exposicion directa al sol", "Trazabilidad: LOTE S07-A / BODEGA GYE-MATRIZ / DOC FICTICIO"]
    elif kind == "catalog":
        title = "CATALOGO FICTICIO S07"
        lines = ["Pagina 01 - Linea de oficina | SILLA EJECUTIVA ALTOSA", "Codigo: SILLA-EJ-01 | Precio referencial ficticio: USD 128.50", "Colores: azul corporativo, gris grafito, negro", "Los valores y productos son ficticios para pruebas de calidad."]
    else:
        title = "DOCUMENTO GENERAL FICTICIO S07"
        lines = ["Este documento no corresponde a una persona ni transaccion real.", "Se utiliza para verificar que categorias ORIGINAL_ONLY no se optimizan.", "Texto de control: ALTOSA-S07-SCAN-0001", "Integridad y legibilidad deben conservarse sin transformacion."]
    y = draw_text_block(draw, int(w * 0.12), int(h * 0.11), [(title, 0.075, True)], spacing=1.3)
    for line in lines:
        y += int(h * 0.015)
        y = draw_text_block(draw, int(w * 0.12), y, [(line, 0.038, False)], spacing=1.35)
    draw.rectangle((int(w * 0.12), int(h * 0.60), int(w * 0.50), int(h * 0.86)), outline=(70, 80, 96), width=5)
    for idx in range(6):
        yy = int(h * (0.64 + idx * 0.032))
        draw.line((int(w * 0.15), yy, int(w * (0.43 + 0.04 * (idx % 3))), yy), fill=(90, 100, 118), width=4)
    draw.text((int(w * 0.58), int(h * 0.72)), "DOCUMENTO FICTICIO S07", font=font(max(16, int(h * 0.036)), True), fill=(150, 40, 46))
    regions = {"label": [0.10, 0.09, 0.90, 0.24], "text": [0.10, 0.26, 0.90, 0.58], "texture": [0.14, 0.62, 0.48, 0.84], "edges": [0.04, 0.04, 0.28, 0.28], "dark": [0.56, 0.68, 0.92, 0.92]}
    img.save(path, "JPEG", quality=92)
    return {"expected_qr": None, "crop_regions": regions, "description": f"Documento ficticio renderizado ({kind}); sin datos reales."}


def gen_invalid_file(path: Path, data: bytes, description: str) -> dict[str, Any]:
    path.write_bytes(data)
    return {"expected_qr": None, "crop_regions": {}, "description": description}


SYNTHETIC_SPECS: list[dict[str, Any]] = [
    {"path": "products/product_silla_3200x2400.jpg", "category": "product_image", "dataset_role": "matrix", "origin": "synthetic_photo", "generator": gen_product_chair},
    {"path": "products/product_laptop_2400x1800.jpg", "category": "product_image", "dataset_role": "normal_extra", "origin": "synthetic_photo", "generator": gen_product_laptop},
    {"path": "products/product_caja_900x700.jpg", "category": "product_image", "dataset_role": "small_no_upscale", "origin": "synthetic_photo", "generator": gen_product_small},
    {"path": "warehouse/warehouse_estante_2000x1500.jpg", "category": "warehouse_evidence", "dataset_role": "matrix", "origin": "synthetic_photo", "generator": gen_warehouse},
    {"path": "damages/damage_parachoques_3000x2000.jpg", "category": "damage_evidence", "dataset_role": "matrix", "origin": "synthetic_photo", "generator": gen_damage},
    {"path": "deliveries/delivery_entrega_2400x1800.jpg", "category": "delivery_photo", "dataset_role": "matrix", "origin": "synthetic_photo", "generator": gen_delivery},
    {"path": "deliveries/delivery_orientacion_1600x1200.jpg", "category": "delivery_photo", "dataset_role": "orientation_test", "origin": "synthetic_photo", "generator": gen_delivery_orientation},
    {"path": "receipts/receipt_factura_1600x2400.jpg", "category": "payment_receipt", "dataset_role": "matrix", "origin": "synthetic_document_image", "generator": gen_receipt},
    {"path": "signatures/signature_alpha_1200x800.png", "category": "delivery_signature", "dataset_role": "signature", "origin": "synthetic_signature", "generator": lambda path: gen_signature(path, 1200, 800, 8101)},
    {"path": "signatures/signature_alpha_2400x1600.png", "category": "delivery_signature", "dataset_role": "signature", "origin": "synthetic_signature", "generator": lambda path: gen_signature(path, 2400, 1600, 8102)},
    {"path": "documents/technical_sheet_1800x1200.jpg", "category": "technical_sheet", "dataset_role": "normal_extra", "origin": "synthetic_document_image", "generator": lambda path: gen_document_image(path, "technical")},
    {"path": "documents/catalog_page_1600x1200.jpg", "category": "catalog", "dataset_role": "normal_extra", "origin": "synthetic_document_image", "generator": lambda path: gen_document_image(path, "catalog")},
    {"path": "documents/general_document_scan_1600x1200.jpg", "category": "general_document", "dataset_role": "original_only_compare", "origin": "synthetic_document_image", "generator": lambda path: gen_document_image(path, "general")},
    {"path": "documents/invoice_ficticia.pdf", "category": "invoice", "dataset_role": "document_pdf", "origin": "fictitious_document", "generator": None, "pdf_lines": ["DOCUMENTO FICTICIO S07 - FACTURA SIN VALIDEZ TRIBUTARIA", "Emisor ficticio: ALTOSA DEMO S.A. | RUC: 0000000000001", "Factura ficticia: FAC-S07-0007 | Fecha: 2026-12-29", "Cliente ficticio: CLIENTE DE PRUEBA S07", "Detalle: Silla ejecutiva (1) USD 128.50; Caja (2) USD 6.40", "Total ficticio: USD 180.15", "Sin datos personales reales. Prueba de integridad S07."]},
    {"path": "documents/credit_note_ficticia.pdf", "category": "credit_document", "dataset_role": "document_pdf", "origin": "fictitious_document", "generator": None, "pdf_lines": ["DOCUMENTO FICTICIO S07 - NOTA DE CREDITO SIN VALIDEZ TRIBUTARIA", "Emisor ficticio: ALTOSA DEMO S.A. | Nota ficticia: NC-S07-0002", "Motivo ficticio: ajuste de prueba | Total ficticio: USD 12.75", "Sin datos personales reales. Prueba de integridad S07."]},
    {"path": "invalid/corrupted_photo.jpg", "category": "invalid", "dataset_role": "invalid_corrupt", "origin": "synthetic_invalid", "generator": lambda path: gen_invalid_file(path, b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01CORRUPTED-S07", "JPEG corrupto sintético para probar rechazo controlado.")},
    {"path": "invalid/fake_iphone.heic", "category": "invalid", "dataset_role": "invalid_heic", "origin": "synthetic_invalid", "generator": lambda path: gen_invalid_file(path, b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic", "Cabecera HEIC sintética (sin fotografía real) para probar rechazo controlado.")},
    {"path": "invalid/oversized_pixels_9000x5000.jpg", "category": "invalid", "dataset_role": "invalid_pixels", "origin": "synthetic_invalid", "generator": None, "synthetic_oversized": True},
]


def ensure_dataset(dataset_dir: Path) -> dict[str, Any]:
    """Crea estructura y fixtures sintéticos si no existen; no pisa archivos del usuario."""
    dataset_dir.mkdir(parents=True, exist_ok=True)
    for folder in FOLDER_CATEGORY:
        (dataset_dir / folder).mkdir(parents=True, exist_ok=True)
    manifest_path = dataset_dir / "dataset_manifest.json"
    manifest: dict[str, Any] = {"version": SYNTHETIC_VERSION, "files": []}
    if manifest_path.exists():
        try:
            loaded = json.loads(manifest_path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict) and isinstance(loaded.get("files"), list):
                manifest = loaded
        except Exception:
            manifest = {"version": SYNTHETIC_VERSION, "files": []}
    entries_by_path = {entry.get("path"): entry for entry in manifest.get("files", []) if isinstance(entry, dict)}
    spec_paths = set()
    for spec in SYNTHETIC_SPECS:
        rel = spec["path"]
        spec_paths.add(rel)
        target = dataset_dir / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        detail: dict[str, Any]
        generated_now = False
        if target.exists():
            detail = {}
        elif spec.get("synthetic_oversized"):
            huge = Image.new("RGB", (9000, 5000), (168, 176, 186))
            draw = ImageDraw.Draw(huge)
            draw.rectangle((100, 100, 8900, 4900), outline=(40, 48, 60), width=40)
            huge.save(target, "JPEG", quality=70)
            detail = {"expected_qr": None, "crop_regions": DEFAULT_CROPS, "description": "JPEG 9000x5000 (45 MP) sobre el límite de píxeles para probar rechazo."}
            generated_now = True
        elif spec.get("pdf_lines"):
            target.write_bytes(make_pdf(spec["pdf_lines"]))
            detail = {"expected_qr": None, "crop_regions": {}, "description": "PDF ficticio mínimo; sin datos personales reales."}
            generated_now = True
        else:
            detail = spec["generator"](target)
            generated_now = True
        if generated_now or rel in entries_by_path:
            base = dict(entries_by_path.get(rel, {}))
            base.update({
                "path": rel,
                "category": spec["category"],
                "dataset_role": spec["dataset_role"],
                "origin": spec["origin"],
                "description": detail.get("description", base.get("description", "")),
                "expected_qr": detail.get("expected_qr", base.get("expected_qr")),
                "crop_regions": detail.get("crop_regions") or base.get("crop_regions") or DEFAULT_CROPS,
            })
            entries_by_path[rel] = base
    # Conservar entradas de usuario que no correspondan a fixtures generados.
    for path, entry in list(entries_by_path.items()):
        if path not in spec_paths and not (dataset_dir / path).exists():
            entries_by_path.pop(path, None)
    manifest["version"] = SYNTHETIC_VERSION
    manifest["files"] = sorted(entries_by_path.values(), key=lambda item: str(item.get("path", "")))
    save_json(manifest_path, manifest)
    return manifest


def build_inventory(dataset_dir: Path, manifest: dict[str, Any]) -> list[dict[str, Any]]:
    manifest_by_path = {entry.get("path"): entry for entry in manifest.get("files", []) if isinstance(entry, dict)}
    rows: list[dict[str, Any]] = []
    for path in sorted(dataset_dir.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(dataset_dir).as_posix()
        if path.name.startswith(".") or path.name.lower().startswith("readme") or path.name == "dataset_manifest.json":
            continue
        meta = manifest_by_path.get(rel, {})
        folder = rel.split("/")[0]
        category = meta.get("category") or FOLDER_CATEGORY.get(folder, "general_document")
        origin = meta.get("origin") or "user-provided (sin clasificar)"
        suffix = path.suffix.lower()
        row: dict[str, Any] = {
            "image_id": f"{folder}/{path.stem}",
            "relative_path": rel,
            "category": category,
            "dataset_role": meta.get("dataset_role") or "unclassified",
            "origin": origin,
            "format": None,
            "mime_type_guess": mimetypes.guess_type(path.name)[0],
            "size_bytes": path.stat().st_size,
            "width": None,
            "height": None,
            "display_width": None,
            "display_height": None,
            "exif_orientation": None,
            "has_transparency": None,
            "sha256": sha256_file(path),
            "valid": False,
            "valid_for_lab": False,
            "issue": None,
            "description": meta.get("description", ""),
            "expected_qr": meta.get("expected_qr"),
        }
        data = path.read_bytes() if path.stat().st_size <= 30 * 1024 * 1024 else b""
        if data.startswith(b"%PDF-"):
            row.update({"format": "pdf", "mime_type_guess": "application/pdf", "valid": True, "issue": None})
        elif suffix in IMAGE_EXTS or folder == "invalid":
            try:
                with Image.open(path) as im:
                    row["format"] = (im.format or "").lower() or None
                    row["mime_type_guess"] = Image.MIME.get(im.format or "", row["mime_type_guess"])
                    w, h = im.size
                    orientation = int(im.getexif().get(0x0112, 1) or 1)
                    has_alpha = im.mode in ("RGBA", "LA") or "transparency" in im.info
                    row.update({"width": w, "height": h, "exif_orientation": orientation, "has_transparency": bool(has_alpha)})
                    display_w, display_h = (h, w) if orientation >= 5 else (w, h)
                    row.update({"display_width": display_w, "display_height": display_h})
                    if w * h > MAX_IMAGE_PIXELS:
                        row["issue"] = "exceeds_max_image_pixels"
                    else:
                        im.load()
                        row["valid"] = True
                        row["valid_for_lab"] = True
            except Exception as exc:
                row["issue"] = f"invalid_or_unsupported: {type(exc).__name__}"
                if suffix == ".heic" or b"ftypheic" in data[:32]:
                    row["format"] = "heic"
                    row["mime_type_guess"] = "image/heic"
                    row["issue"] = "unsupported_heic_rejected_by_design"
        else:
            row["issue"] = "unsupported_extension"
        rows.append(row)
    return rows


def ensure_processing_benchmark_images(output_dir: Path) -> list[dict[str, Any]]:
    specs = [
        ("500KB", 500 * 1024, 1600, 1200),
        ("1MB", 1024 * 1024, 2000, 1400),
        ("3MB", 3 * 1024 * 1024, 3000, 2000),
        ("5MB", 5 * 1024 * 1024, 3600, 2400),
        ("10MB", 10 * 1024 * 1024, 4000, 3000),
    ]
    directory = output_dir / "benchmark_inputs"
    directory.mkdir(parents=True, exist_ok=True)
    rows = []
    for index, (label, target_bytes, width, height) in enumerate(specs):
        path = directory / f"bench_{label}.jpg"
        if not path.exists():
            base = texture_base(width, height, 9100 + index, (92 + index * 5, 104, 128))
            best: tuple[int, int, bytes] | None = None
            qualities = list(range(40, 99, 4))
            for q in qualities:
                buf = io.BytesIO()
                base.save(buf, "JPEG", quality=q)
                size = len(buf.getvalue())
                if best is None or abs(size - target_bytes) < abs(best[1] - target_bytes):
                    best = (q, size, buf.getvalue())
            assert best is not None
            for q in range(max(20, best[0] - 3), min(100, best[0] + 4)):
                buf = io.BytesIO()
                base.save(buf, "JPEG", quality=q)
                size = len(buf.getvalue())
                if abs(size - target_bytes) < abs(best[1] - target_bytes):
                    best = (q, size, buf.getvalue())
            path.write_bytes(best[2])
            chosen_quality = best[0]
        else:
            chosen_quality = None
        with Image.open(path) as im:
            w, h = im.size
        rows.append({
            "size_label": label,
            "path": str(path),
            "target_bytes": target_bytes,
            "actual_bytes": path.stat().st_size,
            "width": w,
            "height": h,
            "generated_quality": chosen_quality,
            "sha256": sha256_file(path),
            "synthetic": True,
        })
    return rows


class ApiError(RuntimeError):
    def __init__(self, status: int, code: str, message: str, request_id: str | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.request_id = request_id

    def to_dict(self) -> dict[str, Any]:
        return {"status": self.status, "code": self.code, "message": self.message, "request_id": self.request_id}


def _extract_error(status: int, payload: Any, fallback: str) -> ApiError:
    if isinstance(payload, dict) and isinstance(payload.get("error"), dict):
        err = payload["error"]
        return ApiError(status, str(err.get("code", "REQUEST_FAILED")), str(err.get("message", fallback)), err.get("request_id"))
    return ApiError(status, "REQUEST_FAILED", fallback)


class UnyxClient:
    def __init__(self, base_url: str, timeout: float = 120.0):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.token: str | None = None
        self.project_id: str | None = None
        self.api_key: str | None = None
        self.rate_limit_hits = 0
        self.session_admin = requests.Session()
        self.session_api = requests.Session()
        self.session_public = requests.Session()

    def _headers(self, auth: str = "admin") -> dict[str, str]:
        headers: dict[str, str] = {}
        if auth == "admin":
            if not self.token:
                raise ApiError(0, "NOT_AUTHENTICATED", "Inicia sesión administrativa primero.")
            headers["Authorization"] = f"Bearer {self.token}"
            if self.project_id:
                headers["X-Project-Id"] = self.project_id
        elif auth == "api_key":
            if not self.api_key:
                raise ApiError(0, "API_KEY_MISSING", "API Key de prueba no disponible.")
            headers["X-API-Key"] = self.api_key
        return headers

    def _session(self, auth: str) -> requests.Session:
        return self.session_admin if auth == "admin" else (self.session_api if auth == "api_key" else self.session_public)

    def request(self, method: str, path: str, *, auth: str = "admin", json_body: Any = None, params: dict[str, Any] | None = None, timeout: float | None = None, retry_429: bool = True, allow_error: bool = False) -> Any:
        headers = self._headers(auth)
        session = self._session(auth)
        attempts = 4 if retry_429 else 1
        last_exc: Exception | None = None
        for attempt in range(attempts):
            t0 = time.perf_counter()
            try:
                response = session.request(method, f"{self.base_url}{path}", headers=headers, json=json_body, params=params, timeout=timeout or self.timeout)
            except requests.RequestException as exc:
                last_exc = exc
                raise ApiError(0, "NETWORK_ERROR", type(exc).__name__) from exc
            if response.status_code == 429 and retry_429 and attempt < attempts - 1:
                self.rate_limit_hits += 1
                retry_after = response.headers.get("Retry-After")
                wait = float(retry_after) if retry_after and retry_after.replace(".", "", 1).isdigit() else min(15.0, 1.5 * (2 ** attempt))
                time.sleep(min(20.0, wait) + 0.1)
                continue
            try:
                payload = response.json() if response.content else None
            except Exception:
                payload = None
            if response.status_code >= 400:
                error = _extract_error(response.status_code, payload, f"HTTP {response.status_code}")
                if allow_error:
                    return {"status": response.status_code, "ok": False, "error": error.to_dict(), "payload": payload, "elapsed_ms": round((time.perf_counter() - t0) * 1000, 3)}
                raise error
            return payload.get("data", payload) if isinstance(payload, dict) and "success" in payload else payload
        raise ApiError(0, "NETWORK_ERROR", type(last_exc).__name__ if last_exc else "unknown")

    def raw_request(self, method: str, path: str, *, auth: str = "admin", body: bytes | None = None, headers: dict[str, str] | None = None, timeout: float | None = None, retry_429: bool = True) -> dict[str, Any]:
        merged = self._headers(auth)
        if headers:
            merged.update(headers)
        session = self._session(auth)
        attempts = 4 if retry_429 else 1
        for attempt in range(attempts):
            t0 = time.perf_counter()
            response = session.request(method, f"{self.base_url}{path}", headers=merged, data=body, timeout=timeout or self.timeout)
            elapsed_ms = round((time.perf_counter() - t0) * 1000, 3)
            if response.status_code == 429 and retry_429 and attempt < attempts - 1:
                self.rate_limit_hits += 1
                retry_after = response.headers.get("Retry-After")
                wait = float(retry_after) if retry_after and retry_after.replace(".", "", 1).isdigit() else min(15.0, 1.5 * (2 ** attempt))
                time.sleep(min(20.0, wait) + 0.1)
                continue
            content = response.content
            try:
                payload = response.json() if content else None
            except Exception:
                payload = None
            return {"status": response.status_code, "ok": 200 <= response.status_code < 300, "body": payload, "bytes": content, "headers": dict(response.headers), "elapsed_ms": elapsed_ms}
        raise ApiError(0, "NETWORK_ERROR", "retry_exhausted")

    def login(self, email: str, password: str) -> dict[str, Any]:
        data = self.request("POST", "/api/v1/auth/login", auth="none", json_body={"email": email, "password": password}, retry_429=False)
        self.token = data["access_token"]
        return {"user": data.get("user", {}), "expires_in": data.get("expires_in")}

    def health(self) -> dict[str, Any]:
        return self.request("GET", "/health", auth="none")

    def ready(self) -> dict[str, Any]:
        return self.request("GET", "/ready", auth="none")

    def info(self) -> dict[str, Any]:
        return self.request("GET", "/api/v1/info", auth="none")

    def list_projects(self, limit: int = 100) -> list[dict[str, Any]]:
        data = self.request("GET", "/api/v1/projects", auth="admin", params={"limit": limit})
        return data.get("items", [])

    def get_project(self, project_id: str) -> dict[str, Any]:
        data = self.request("GET", f"/api/v1/projects/{project_id}", auth="admin")
        return {"project": data.get("project"), "project_role": data.get("project_role")}

    def create_project(self, payload: dict[str, Any]) -> dict[str, Any]:
        return self.request("POST", "/api/v1/projects", auth="admin", json_body=payload)["project"]

    def reactivate_project(self, project_id: str) -> dict[str, Any]:
        return self.request("POST", f"/api/v1/projects/{project_id}/reactivate", auth="admin")

    def create_api_key(self, name: str, scopes: list[str]) -> dict[str, Any]:
        if not self.project_id:
            raise ApiError(0, "PROJECT_MISSING", "Proyecto no configurado.")
        return self.request("POST", f"/api/v1/projects/{self.project_id}/api-keys", auth="admin", json_body={"name": name, "scopes": scopes})

    def revoke_api_key(self, key_id: str) -> dict[str, Any]:
        return self.request("POST", f"/api/v1/projects/{self.project_id}/api-keys/{key_id}/revoke", auth="admin", json_body={})

    def create_user(self, email: str, name: str, password: str, role: str = "VIEWER") -> dict[str, Any]:
        return self.request("POST", "/api/v1/users", auth="admin", json_body={"email": email, "name": name, "password": password, "role": role})["user"]

    def add_member(self, project_id: str, user_id: str, role: str) -> dict[str, Any]:
        return self.request("POST", f"/api/v1/projects/{project_id}/members", auth="admin", json_body={"user_id": user_id, "role": role})

    def remove_member(self, project_id: str, user_id: str) -> Any:
        return self.request("DELETE", f"/api/v1/projects/{project_id}/members/{user_id}", auth="admin")

    def disable_user(self, user_id: str) -> Any:
        return self.request("PATCH", f"/api/v1/users/{user_id}", auth="admin", json_body={"status": "DISABLED"})

    def list_files(self, params: dict[str, Any] | None = None, auth: str = "api_key") -> dict[str, Any]:
        return self.request("GET", "/api/v1/files", auth=auth, params=params or {"limit": 100})

    def get_file(self, file_id: str, auth: str = "admin") -> dict[str, Any]:
        return self.request("GET", f"/api/v1/files/{file_id}", auth=auth)

    def delete_file(self, file_id: str, auth: str = "admin") -> dict[str, Any]:
        return self.request("DELETE", f"/api/v1/files/{file_id}", auth=auth)

    def storage_stats(self, auth: str = "api_key") -> dict[str, Any]:
        return self.request("GET", "/api/v1/storage/stats", auth=auth)

    def signed_url(self, file_id: str, representation: str = "primary", expires_in_seconds: int = 300, auth: str = "api_key") -> dict[str, Any]:
        return self.request("POST", f"/api/v1/files/{file_id}/signed-url", auth=auth, json_body={"representation": representation, "expires_in_seconds": expires_in_seconds})


def ensure_s07_project(client: UnyxClient, preferred_project_id: str | None = None) -> dict[str, Any]:
    if preferred_project_id:
        detail = client.get_project(preferred_project_id)
        if detail["project"]["status"] != "ACTIVE":
            client.reactivate_project(preferred_project_id)
            detail = client.get_project(preferred_project_id)
        client.project_id = preferred_project_id
        return detail
    projects = client.list_projects(100)
    match = next((p for p in projects if p["slug"] == "altosa-dev-s07"), None)
    if match is None:
        match = client.create_project({
            "name": "ALTOSA-DEV-S07",
            "slug": "altosa-dev-s07",
            "description": "Proyecto ficticio de benchmark de calidad y rendimiento S07.",
            "storage_quota_bytes": "1073741824",
            "max_file_size_bytes": "26214400",
            "allowed_mime_types": ["image/jpeg", "image/png", "image/webp", "application/pdf"],
            "default_visibility": "PRIVATE",
        })
    if match["status"] != "ACTIVE":
        client.reactivate_project(match["id"])
    client.project_id = match["id"]
    return client.get_project(match["id"])


def ensure_api_key(client: UnyxClient, provided_key: str | None) -> dict[str, Any]:
    if provided_key:
        client.api_key = provided_key
        return {"created": False, "scopes": None, "key_id": None}
    scopes = ["files:upload", "files:read", "files:list", "files:signed-url", "storage:stats"]
    result = client.create_api_key("S07 benchmark storage", scopes)
    client.api_key = result["secret"]
    return {"created": True, "scopes": scopes, "key_id": result["api_key"]["id"]}


def _multipart_lab(client: UnyxClient, image_bytes: bytes, filename: str, mime: str, fields: dict[str, Any], *, timeout: float = 180.0, retry_429: bool = True) -> dict[str, Any]:
    data = {k: str(v) for k, v in fields.items() if v is not None}
    headers = client._headers("admin")
    session = client.session_admin
    attempts = 4 if retry_429 else 1
    for attempt in range(attempts):
        t0 = time.perf_counter()
        response = session.post(
            f"{client.base_url}/api/v1/optimization/preview",
            headers=headers,
            data=data,
            files={"file": (filename, image_bytes, mime)},
            timeout=timeout,
        )
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 3)
        if response.status_code == 429 and retry_429 and attempt < attempts - 1:
            client.rate_limit_hits += 1
            retry_after = response.headers.get("Retry-After")
            wait = float(retry_after) if retry_after and retry_after.replace(".", "", 1).isdigit() else min(15.0, 1.5 * (2 ** attempt))
            time.sleep(min(20.0, wait) + 0.1)
            continue
        try:
            payload = response.json() if response.content else None
        except Exception:
            payload = None
        return {"status": response.status_code, "ok": response.status_code == 200, "body": payload, "elapsed_ms": elapsed_ms, "headers": dict(response.headers)}
    raise ApiError(0, "NETWORK_ERROR", "retry_exhausted")


def lab_post_raw(client: UnyxClient, image_path: Path, *, profile: str = "product_image", quality: int | None = None, max_dimension: int | None = None, lossless: bool | None = None, generate_thumbnail: bool | None = None, timeout: float = 180.0, retry_429: bool = True) -> dict[str, Any]:
    suffix = image_path.suffix.lower()
    mime = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}.get(suffix, "application/octet-stream")
    fields = {"profile": profile, "quality": quality, "max_dimension": max_dimension, "lossless": None if lossless is None else ("true" if lossless else "false"), "generate_thumbnail": None if generate_thumbnail is None else ("true" if generate_thumbnail else "false")}
    result = _multipart_lab(client, image_path.read_bytes(), image_path.name, mime, fields, timeout=timeout, retry_429=retry_429)
    if result["ok"] and isinstance(result["body"], dict):
        result["data"] = result["body"].get("data")
    else:
        result["error"] = (result["body"] or {}).get("error") if isinstance(result["body"], dict) else None
    return result


def lab_post_bytes_raw(client: UnyxClient, image_bytes: bytes, filename: str, mime: str, fields: dict[str, Any], timeout: float = 180.0, retry_429: bool = True) -> dict[str, Any]:
    result = _multipart_lab(client, image_bytes, filename, mime, fields, timeout=timeout, retry_429=retry_429)
    if result["ok"] and isinstance(result["body"], dict):
        result["data"] = result["body"].get("data")
    else:
        result["error"] = (result["body"] or {}).get("error") if isinstance(result["body"], dict) else None
    return result


def lab_get_result(client: UnyxClient, preview_id: str, kind: str = "optimized", timeout: float = 120.0) -> dict[str, Any]:
    t0 = time.perf_counter()
    response = client.session_admin.get(
        f"{client.base_url}/api/v1/optimization/preview/{preview_id}/result",
        params={"kind": kind},
        headers=client._headers("admin"),
        timeout=timeout,
    )
    content = response.content
    elapsed_ms = round((time.perf_counter() - t0) * 1000, 3)
    payload = None
    if response.headers.get("content-type", "").startswith("application/json"):
        try:
            payload = response.json()
        except Exception:
            payload = None
    return {"status": response.status_code, "ok": response.status_code == 200, "bytes": content, "headers": {k.lower(): v for k, v in response.headers.items()}, "elapsed_ms": elapsed_ms, "error": (payload or {}).get("error") if isinstance(payload, dict) else None}


def lab_delete(client: UnyxClient, preview_id: str) -> dict[str, Any]:
    try:
        response = client.raw_request("DELETE", f"/api/v1/optimization/preview/{preview_id}", auth="admin")
        if response["ok"]:
            body = response.get("body")
            return {"ok": True, "data": body.get("data", body) if isinstance(body, dict) else None, "elapsed_ms": response["elapsed_ms"]}
        error = _extract_error(response["status"], response.get("body"), "No se pudo liberar el preview.")
        return {"ok": False, "error": error.to_dict(), "elapsed_ms": response["elapsed_ms"]}
    except ApiError as exc:
        return {"ok": False, "error": exc.to_dict()}


def run_lab(client: UnyxClient, image_path: Path, *, profile: str = "product_image", quality: int | None = None, max_dimension: int | None = None, lossless: bool | None = None, generate_thumbnail: bool | None = None, fetch_thumbnail: bool = False, timeout: float = 180.0) -> dict[str, Any]:
    post = lab_post_raw(client, image_path, profile=profile, quality=quality, max_dimension=max_dimension, lossless=lossless, generate_thumbnail=generate_thumbnail, timeout=timeout, retry_429=True)
    if not post["ok"]:
        raise ApiError(post["status"], (post.get("error") or {}).get("code", "LAB_FAILED"), (post.get("error") or {}).get("message", "LAB_FAILED"), (post.get("error") or {}).get("request_id"))
    data = post["data"]
    preview_id = data["preview_id"]
    timings = {"request_total_ms": post["elapsed_ms"], "server_processing_ms": data.get("processing_time_ms")}
    result: dict[str, Any] = {"metrics": data, "timings": timings, "preview_id": preview_id, "optimized_bytes": None, "thumbnail_bytes": None, "delete": None}
    try:
        optimized = lab_get_result(client, preview_id, "optimized")
        if not optimized["ok"]:
            raise ApiError(optimized["status"], (optimized.get("error") or {}).get("code", "LAB_RESULT_FAILED"), "No se pudo descargar el preview optimizado.")
        result["optimized_bytes"] = optimized["bytes"]
        result["optimized_headers"] = optimized["headers"]
        timings["optimized_download_ms"] = optimized["elapsed_ms"]
        if fetch_thumbnail and data.get("thumbnail"):
            thumb = lab_get_result(client, preview_id, "thumbnail")
            if thumb["ok"]:
                result["thumbnail_bytes"] = thumb["bytes"]
                timings["thumbnail_download_ms"] = thumb["elapsed_ms"]
            else:
                timings["thumbnail_download_error"] = (thumb.get("error") or {}).get("code")
        return result
    finally:
        delete_result = lab_delete(client, preview_id)
        result["delete"] = delete_result
        timings["delete_ms"] = delete_result.get("elapsed_ms")


def server_upload_once(base_url: str, api_key: str, image_bytes: bytes, filename: str, mime: str, fields: dict[str, Any], idempotency_key: str | None = None, timeout: float = 180.0) -> dict[str, Any]:
    data = {k: str(v) for k, v in fields.items() if v is not None}
    headers = {"X-API-Key": api_key}
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key
    session = requests.Session()
    t0 = time.perf_counter()
    try:
        response = session.post(f"{base_url.rstrip('/')}/api/v1/files", headers=headers, data=data, files={"file": (filename, image_bytes, mime)}, timeout=timeout)
    except requests.RequestException as exc:
        raise ApiError(0, "NETWORK_ERROR", type(exc).__name__) from exc
    elapsed_ms = round((time.perf_counter() - t0) * 1000, 3)
    try:
        payload = response.json() if response.content else None
    except Exception:
        payload = None
    result = {"status": response.status_code, "ok": 200 <= response.status_code < 300, "body": payload, "elapsed_ms": elapsed_ms, "headers": {k.lower(): v for k, v in response.headers.items()}}
    if isinstance(payload, dict) and "success" in payload:
        result["data"] = payload.get("data")
    if not result["ok"]:
        error = _extract_error(response.status_code, payload, f"HTTP {response.status_code}")
        result["error"] = error.to_dict()
    return result


def download_file_bytes(client: UnyxClient, path: str, *, auth: str = "api_key", timeout: float = 120.0) -> dict[str, Any]:
    t0 = time.perf_counter()
    response = client._session(auth).get(f"{client.base_url}{path}", headers=client._headers(auth), stream=True, timeout=timeout)
    headers = {k.lower(): v for k, v in response.headers.items()}
    chunks = []
    try:
        for chunk in response.iter_content(1024 * 1024):
            if chunk:
                chunks.append(chunk)
    finally:
        response.close()
    elapsed_ms = round((time.perf_counter() - t0) * 1000, 3)
    content = b"".join(chunks)
    payload = None
    if headers.get("content-type", "").startswith("application/json"):
        try:
            payload = json.loads(content.decode("utf-8"))
        except Exception:
            payload = None
    return {"status": response.status_code, "ok": 200 <= response.status_code < 300, "bytes": content, "headers": headers, "elapsed_ms": elapsed_ms, "error": (payload or {}).get("error") if isinstance(payload, dict) else None}


def download_external_url(url: str, timeout: float = 120.0) -> dict[str, Any]:
    t0 = time.perf_counter()
    response = requests.get(url, timeout=timeout)
    elapsed_ms = round((time.perf_counter() - t0) * 1000, 3)
    return {"status": response.status_code, "ok": response.status_code == 200, "bytes": response.content, "headers": {k.lower(): v for k, v in response.headers.items()}, "elapsed_ms": elapsed_ms}


# --------------------------- Métricas de calidad ---------------------------


def load_normalized(data: bytes) -> Image.Image:
    img = Image.open(io.BytesIO(data))
    img.load()
    return ImageOps.exif_transpose(img).copy()


def normalized_has_alpha(img: Image.Image) -> bool:
    return img.mode in ("RGBA", "LA") or "transparency" in img.info


def composite_on_gray(img: Image.Image) -> Image.Image:
    if normalized_has_alpha(img):
        rgba = img.convert("RGBA")
        return Image.alpha_composite(Image.new("RGBA", rgba.size, (128, 128, 128, 255)), rgba).convert("RGB")
    return img.convert("RGB")


class QualityEvaluator:
    """Calcula SSIM/PSNR normalizando orientación; referencia Lanczos documentada."""

    def __init__(self, original_bytes: bytes):
        self.original_norm = load_normalized(original_bytes)
        self.original_rgb = composite_on_gray(self.original_norm)
        self.original_size = self.original_rgb.size
        self.original_has_alpha = normalized_has_alpha(self.original_norm)
        self._ref_cache: dict[tuple[int, int], tuple[np.ndarray, str]] = {}

    def reference(self, size: tuple[int, int]) -> tuple[np.ndarray, str]:
        if size in self._ref_cache:
            return self._ref_cache[size]
        if size == self.original_size:
            array = np.asarray(self.original_rgb, dtype=np.uint8)
            method = "original_pixels"
        else:
            resized = self.original_rgb.resize(size, Image.Resampling.LANCZOS)
            array = np.asarray(resized, dtype=np.uint8)
            method = "original_resized_lanczos_to_optimized_dims"
        self._ref_cache[size] = (array, method)
        return self._ref_cache[size]

    def evaluate(self, optimized_bytes: bytes) -> dict[str, Any]:
        opt_norm = load_normalized(optimized_bytes)
        opt_rgb = composite_on_gray(opt_norm)
        opt_arr = np.asarray(opt_rgb, dtype=np.uint8)
        ref_arr, method = self.reference(opt_rgb.size)
        same = ref_arr.shape == opt_arr.shape
        ssim_val = structural_similarity(ref_arr, opt_arr, channel_axis=2, data_range=255) if same else None
        if same:
            if np.array_equal(ref_arr, opt_arr):
                psnr_val = float("inf")
            else:
                psnr_val = float(peak_signal_noise_ratio(ref_arr, opt_arr, data_range=255))
        else:
            psnr_val = None
        ow, oh = self.original_size
        nw, nh = opt_rgb.size
        orig_aspect = ow / oh
        opt_aspect = nw / nh
        aspect_dev = abs(opt_aspect - orig_aspect) / orig_aspect * 100.0
        return {
            "original_width": ow,
            "original_height": oh,
            "optimized_width": nw,
            "optimized_height": nh,
            "resized": (nw, nh) != (ow, oh),
            "upscaled": nw > ow or nh > oh,
            "aspect_deviation_percent": round(aspect_dev, 4),
            "original_has_alpha": self.original_has_alpha,
            "optimized_has_alpha": normalized_has_alpha(opt_norm),
            "transparency_preserved": (not self.original_has_alpha) or normalized_has_alpha(opt_norm),
            "reference_method": method,
            "reference_dimensions": f"{nw}x{nh}",
            "ssim": round(float(ssim_val), 6) if ssim_val is not None else None,
            "psnr_db": psnr_val,
            "exact_pixels_vs_reference": bool(same and np.array_equal(ref_arr, opt_arr)),
        }


def compare_lossless_pixels(original_bytes: bytes, optimized_bytes: bytes) -> dict[str, Any]:
    orig = load_normalized(original_bytes)
    opt = load_normalized(optimized_bytes)
    result: dict[str, Any] = {
        "original_mode": orig.mode,
        "optimized_mode": opt.mode,
        "original_size": list(orig.size),
        "optimized_size": list(opt.size),
        "dimensions_equal": orig.size == opt.size,
        "original_has_alpha": normalized_has_alpha(orig),
        "optimized_has_alpha": normalized_has_alpha(opt),
        "exact_decoded_pixels_equal": False,
        "max_abs_channel_diff": None,
        "differing_pixel_percent": None,
    }
    if orig.size != opt.size:
        return result
    o = np.asarray(orig.convert("RGBA"), dtype=np.int16)
    p = np.asarray(opt.convert("RGBA"), dtype=np.int16)
    diff = np.abs(o - p)
    result["exact_decoded_pixels_equal"] = bool(np.array_equal(o, p))
    result["max_abs_channel_diff"] = int(diff.max()) if diff.size else 0
    differing_pixels = np.any(diff > 0, axis=2)
    result["differing_pixel_percent"] = round(float(differing_pixels.mean() * 100.0), 6)
    result["alpha_exact_equal"] = bool(np.array_equal(o[:, :, 3], p[:, :, 3]))
    return result


def decode_qr_bytes(image_bytes: bytes) -> str | None:
    try:
        img = load_normalized(image_bytes).convert("RGB")
        bgr = np.asarray(img)[:, :, ::-1].copy()
        detector = cv2.QRCodeDetector()
        decoded, _points, _ = detector.detectAndDecode(bgr)
        text = (decoded or "").strip()
        return text if text else None
    except Exception:
        return None


def _checkerboard(size: tuple[int, int], tile: int = 24) -> Image.Image:
    w, h = size
    board = Image.new("RGB", (w, h), (232, 232, 232))
    draw = ImageDraw.Draw(board)
    for y in range(0, h, tile):
        for x in range(0, w, tile):
            if ((x // tile) + (y // tile)) % 2 == 0:
                draw.rectangle((x, y, x + tile - 1, y + tile - 1), fill=(196, 196, 196))
    return board


def _display_rgb(img: Image.Image) -> Image.Image:
    if normalized_has_alpha(img):
        rgba = img.convert("RGBA")
        board = _checkerboard(rgba.size, max(12, min(rgba.size) // 24))
        board.paste(rgba, (0, 0), rgba)
        return board
    return img.convert("RGB")


def render_full_comparison(original_bytes: bytes, optimized_bytes: bytes, out_path: Path, title: str, metrics: dict[str, Any] | None = None, max_pane: int = 620) -> str:
    orig = load_normalized(original_bytes)
    opt = load_normalized(optimized_bytes)
    orig_rgb = _display_rgb(orig)
    opt_rgb = _display_rgb(opt)
    panes = []
    for img in (orig_rgb, opt_rgb):
        scale = min(max_pane / img.width, max_pane / img.height, 1.0)
        panes.append(img.resize((max(1, int(img.width * scale)), max(1, int(img.height * scale))), Image.Resampling.LANCZOS))
    header_h, footer_h, gap, margin = 62, 34, 18, 18
    width = max(panes[0].width + panes[1].width + gap + margin * 2, 640)
    height = header_h + max(panes[0].height, panes[1].height) + footer_h + margin * 2
    canvas = Image.new("RGB", (width, height), (245, 247, 250))
    draw = ImageDraw.Draw(canvas)
    draw.text((margin, 16), title[:120], font=font(20, True), fill=(18, 28, 42))
    y = header_h + margin
    x = margin
    for pane, label in ((panes[0], f"Original {orig.width}x{orig.height}"), (panes[1], f"Optimizado WebP {opt.width}x{opt.height}")):
        canvas.paste(pane, (x, y))
        draw.text((x, y + pane.height + 4), label, font=font(13, True), fill=(52, 64, 84))
        x += pane.width + gap
    footer = []
    if metrics:
        if metrics.get("ssim") is not None:
            footer.append(f"SSIM={metrics['ssim']}")
        if metrics.get("psnr_db") is not None:
            psnr = metrics["psnr_db"]
            footer.append(f"PSNR={'inf' if isinstance(psnr, float) and math.isinf(psnr) else psnr}")
        if metrics.get("size_reduction_percent") is not None:
            footer.append(f"Reduccion={metrics['size_reduction_percent']}%")
    if footer:
        draw.text((margin, height - 26), " | ".join(footer), font=font(12), fill=(70, 82, 100))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path, "JPEG", quality=80)
    return str(out_path)


def render_crop_sheet(original_bytes: bytes, optimized_bytes: bytes, regions: dict[str, list[float]], out_path: Path, title: str, max_crop_side: int = 560) -> str:
    orig = _display_rgb(load_normalized(original_bytes))
    opt = _display_rgb(load_normalized(optimized_bytes))
    selected = []
    for name, box in regions.items():
        if not isinstance(box, (list, tuple)) or len(box) != 4:
            continue
        # Recortar a 100% del pixel nativo; si la region es muy grande, usar el centro a 100%.
        crops = []
        for img in (orig, opt):
            w, h = img.size
            x0, y0, x1, y1 = [float(v) for v in box]
            px0, py0, px1, py1 = int(max(0, x0) * w), int(max(0, y0) * h), int(min(1, x1) * w), int(min(1, y1) * h)
            px1, py1 = max(px0 + 2, px1), max(py0 + 2, py1)
            cw, ch = min(max_crop_side, px1 - px0), min(max_crop_side, py1 - py0)
            cx, cy = (px0 + px1) // 2, (py0 + py1) // 2
            left, top = max(0, cx - cw // 2), max(0, cy - ch // 2)
            crops.append(img.crop((left, top, left + cw, top + ch)))
        selected.append((name, crops[0], crops[1]))
    if not selected:
        return render_full_comparison(original_bytes, optimized_bytes, out_path, title)
    row_h = max(max(c0.height, c1.height) for _, c0, c1 in selected) + 44
    width = max(max(c0.width + c1.width for _, c0, c1 in selected) + 80, 720)
    height = 62 + row_h * len(selected) + 16
    canvas = Image.new("RGB", (width, height), (248, 249, 251))
    draw = ImageDraw.Draw(canvas)
    draw.text((18, 16), f"{title} — recortes 100% (1:1 px nativos)", font=font(18, True), fill=(18, 28, 42))
    y = 62
    for name, c0, c1 in selected:
        draw.text((18, y), f"{name}: Original {c0.width}x{c0.height} | Optimizado {c1.width}x{c1.height}", font=font(13, True), fill=(40, 54, 76))
        canvas.paste(c0, (18, y + 22))
        canvas.paste(c1, (36 + c0.width, y + 22))
        y += row_h
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path, "PNG")
    return str(out_path)


# --------------------------- Recursos y R2 ---------------------------


def find_api_pid(preferred: int | None = None) -> int | None:
    """Identifica el proceso Node que escucha el puerto de la API (no scripts Python)."""
    try:
        from urllib.parse import urlparse
        parsed = urlparse(os.getenv("UNYX_STORAGE_API_URL", "http://127.0.0.1:4000"))
        api_port = parsed.port or (443 if parsed.scheme == "https" else 80)
    except Exception:
        api_port = 4000
    if preferred:
        try:
            proc = psutil.Process(preferred)
            if proc.is_running():
                # Validar que el PID preferido no sea el propio notebook.
                if preferred != os.getpid():
                    return preferred
        except psutil.Error:
            pass
    try:
        for conn in psutil.net_connections(kind="inet"):
            if conn.status == "LISTEN" and conn.pid and getattr(conn.laddr, "port", None) == api_port:
                try:
                    proc = psutil.Process(conn.pid)
                    name = (proc.name() or "").lower()
                    if "node" in name and conn.pid != os.getpid():
                        return conn.pid
                except psutil.Error:
                    continue
    except Exception:
        pass
    candidates = []
    for proc in psutil.process_iter(["pid", "name", "cmdline"]):
        try:
            if proc.pid == os.getpid():
                continue
            name = (proc.info.get("name") or "").lower()
            if "node" not in name:
                continue
            cmd = proc.info.get("cmdline") or []
            if any(str(arg).replace("\\", "/").endswith("dist/server.js") for arg in cmd):
                candidates.append(proc.pid)
        except (psutil.Error, TypeError):
            continue
    return candidates[0] if candidates else None


def temp_dir_state(directory: Path) -> dict[str, Any]:
    if not directory.exists():
        return {"exists": False, "files": 0, "bytes": 0}
    files = 0
    total = 0
    for item in directory.iterdir():
        if item.is_file():
            files += 1
            try:
                total += item.stat().st_size
            except OSError:
                pass
    return {"exists": True, "files": files, "bytes": total}


class ResourceSampler:
    """Muestrea RSS/CPU del proceso API real; nunca mide el proceso del notebook."""

    def __init__(self, temp_dir: Path, interval: float = 0.25, preferred_pid: int | None = None):
        self.temp_dir = temp_dir
        self.interval = interval
        self.preferred_pid = preferred_pid
        self.proc: psutil.Process | None = None
        self.pid: int | None = None
        self.samples: list[dict[str, Any]] = []
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._lock = threading.Lock()
        self._ensure_process()

    def _ensure_process(self) -> None:
        pid = find_api_pid(self.preferred_pid)
        if pid is None:
            self.proc = None
            self.pid = None
            return
        if self.proc is None or self.proc.pid != pid or not self.proc.is_running():
            self.pid = pid
            self.proc = psutil.Process(pid)
            self.proc.cpu_percent(interval=None)

    def _sample_once(self) -> dict[str, Any]:
        temp = temp_dir_state(self.temp_dir)
        sample: dict[str, Any] = {"cpu_percent": None, "rss_mb": None, "peak_wset_mb": None, "temp_files": temp["files"], "temp_bytes": temp["bytes"]}
        try:
            self._ensure_process()
            if self.proc is not None:
                sample["cpu_percent"] = round(self.proc.cpu_percent(interval=None), 3)
                mem = self.proc.memory_info()
                sample["rss_mb"] = round(mem.rss / (1024 * 1024), 2)
                peak_wset = getattr(mem, "peak_wset", mem.rss)
                sample["peak_wset_mb"] = round(peak_wset / (1024 * 1024), 2)
        except psutil.Error:
            pass
        return sample

    def start(self) -> None:
        self._stop.clear()
        self.samples = []
        self._ensure_process()
        self.samples.append(self._sample_once())

        def loop() -> None:
            while not self._stop.wait(self.interval):
                with self._lock:
                    self.samples.append(self._sample_once())

        self._thread = threading.Thread(target=loop, daemon=True)
        self._thread.start()

    def stop(self) -> dict[str, Any]:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=5)
            self._thread = None
        post = self._sample_once()
        with self._lock:
            samples = list(self.samples)
        rss_vals = [s["rss_mb"] for s in samples if s["rss_mb"] is not None]
        cpu_vals = [s["cpu_percent"] for s in samples if s["cpu_percent"] is not None]
        peak_vals = [s["peak_wset_mb"] for s in samples if s["peak_wset_mb"] is not None]
        temp_files = [s["temp_files"] for s in samples] + [post["temp_files"]]
        temp_bytes = [s["temp_bytes"] for s in samples] + [post["temp_bytes"]]
        return {
            "api_pid": self.pid,
            "samples": len(samples),
            "initial_rss_mb": rss_vals[0] if rss_vals else None,
            "peak_rss_mb": max(rss_vals) if rss_vals else None,
            "post_rss_mb": post.get("rss_mb"),
            "peak_rss_delta_mb": round(max(rss_vals) - rss_vals[0], 2) if rss_vals else None,
            "peak_working_set_mb": max(peak_vals) if peak_vals else None,
            "cpu_percent_peak": max(cpu_vals) if cpu_vals else None,
            "cpu_percent_mean_sampled": round(float(np.mean(cpu_vals)), 2) if cpu_vals else None,
            "temp_files_peak": max(temp_files) if temp_files else 0,
            "temp_bytes_peak": max(temp_bytes) if temp_bytes else 0,
            "post_temp_files": post.get("temp_files"),
            "post_temp_bytes": post.get("temp_bytes"),
        }


def host_info() -> dict[str, Any]:
    vm = psutil.virtual_memory()
    freq = None
    try:
        freq = psutil.cpu_freq().max
    except Exception:
        pass
    return {
        "platform": platform.platform(),
        "system": platform.system(),
        "release": platform.release(),
        "machine": platform.machine(),
        "processor": platform.processor(),
        "cpu_count_logical": os.cpu_count(),
        "cpu_freq_max_mhz": round(float(freq), 1) if freq else None,
        "total_ram_gb": round(vm.total / (1024 ** 3), 2),
        "python_version": platform.python_version(),
        "host_name_sanitized": "local-host",
        "note": "Resultados del host local no extrapolables directamente al VPS Linux (S08).",
    }


def r2_bucket_summary(prefix: str | None = None) -> dict[str, Any]:
    """Lista el bucket R2 para verificación de limpieza. Devuelve claves solo en memoria."""
    try:
        import boto3
    except Exception as exc:
        return {"available": False, "error": type(exc).__name__}
    required = ["R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME"]
    if any(not os.getenv(name) for name in required):
        return {"available": False, "error": "R2 env vars not loaded"}
    try:
        client = boto3.client(
            "s3",
            endpoint_url=os.environ["R2_ENDPOINT"],
            region_name=os.getenv("R2_REGION", "auto"),
            aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
            aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        )
        bucket = os.environ["R2_BUCKET_NAME"]
        entries: list[tuple[str, int]] = []
        token = None
        while True:
            kwargs: dict[str, Any] = {"Bucket": bucket, "MaxKeys": 1000}
            if token:
                kwargs["ContinuationToken"] = token
            response = client.list_objects_v2(**kwargs)
            for obj in response.get("Contents", []):
                entries.append((obj["Key"], int(obj.get("Size", 0))))
            if response.get("IsTruncated"):
                token = response.get("NextContinuationToken")
            else:
                break
        prefix_entries = [(k, s) for k, s in entries if prefix and k.startswith(prefix)]
        return {
            "available": True,
            "bucket": bucket,
            "object_count": len(entries),
            "total_bytes": sum(size for _, size in entries),
            "prefix": prefix,
            "prefix_object_count": len(prefix_entries) if prefix else None,
            "prefix_total_bytes": sum(size for _, size in prefix_entries) if prefix else None,
            "keys_in_memory": [k for k, _ in entries],
        }
    except Exception as exc:
        return {"available": False, "error": f"{type(exc).__name__}: {exc}"}


def r2_summary_sanitized(summary: dict[str, Any]) -> dict[str, Any]:
    if not summary.get("available"):
        return {"available": False, "error": summary.get("error")}
    return {k: summary.get(k) for k in ["available", "bucket", "object_count", "total_bytes", "prefix", "prefix_object_count"]}


def run_reconcile_dry_run(repo_root: Path, project_id: str) -> dict[str, Any]:
    command = f'pnpm --filter @unyx/api storage:reconcile -- --older-than-minutes=1 --dry-run --project-id={project_id}'
    try:
        completed = subprocess.run(command, cwd=str(repo_root), shell=True, capture_output=True, text=True, timeout=180)
    except Exception as exc:
        return {"ok": False, "error": type(exc).__name__}
    lines = [line.strip() for line in completed.stdout.splitlines() if line.strip().startswith("{")]
    parsed = None
    if lines:
        try:
            parsed = json.loads(lines[-1])
        except Exception:
            parsed = None
    return {"ok": completed.returncode == 0 and bool(parsed and parsed.get("success")), "exit_code": completed.returncode, "result": parsed}
