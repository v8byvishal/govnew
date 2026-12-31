"""Generate resources/icon.ico (PNG-in-ICO, 256px) with only the stdlib."""
import struct
import zlib
from pathlib import Path

SIZE = 256
TEAL = (11, 79, 77)
GOLD = (255, 209, 102)


def png_bytes(size):
    rows = []
    cx = cy = (size - 1) / 2
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            # rounded-corner transparent mask
            dx = max(18 - x, x - (size - 19), 0)
            dy = max(18 - y, y - (size - 19), 0)
            corner = (x < 18 or x > size - 19) and (y < 18 or y > size - 19)
            dist2 = dx * dx + dy * dy
            if corner and dist2 > 18 * 18:
                row += bytes((0, 0, 0, 0)); continue
            # white medical cross inside a gold ring
            in_cross = (abs(x - cx) < size * 0.055 and abs(y - cy) < size * 0.17) or \
                       (abs(y - cy) < size * 0.055 and abs(x - cx) < size * 0.17)
            ring = abs((x - cx) ** 2 + (y - cy) ** 2 - (size * 0.30) ** 2) < size * 9
            if in_cross:
                row += bytes((255, 255, 255, 255))
            elif ring:
                row += bytes(GOLD + (255,))
            else:
                row += bytes(TEAL + (255,))
        rows.append(bytes(row))
    raw = b"".join(rows)

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) +
            chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def main():
    out = Path(__file__).resolve().parent.parent / "resources" / "icon.ico"
    out.parent.mkdir(parents=True, exist_ok=True)
    png = png_bytes(SIZE)
    header = struct.pack("<HHH", 0, 1, 1)
    entry = struct.pack("<BBBBHHII", 0, 0, 0, 0, 1, 32, len(png), 6 + 16)
    out.write_bytes(header + entry + png)
    print(out, out.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
