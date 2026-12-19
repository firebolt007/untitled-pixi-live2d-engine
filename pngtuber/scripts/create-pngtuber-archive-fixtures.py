#!/usr/bin/env python3
"""Package the original CC0 demo as ZIP and stored RAR4 test archives.

RAR headers use the public RAR4 layout. This small fixture writer implements
only uncompressed files; it is not an archive tool or production dependency.
"""
from pathlib import Path
import sys
import tempfile
import struct
import zlib
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
DESTINATION = ROOT / 'tests/fixtures'
sys.path.insert(0, str(ROOT))
from convert import convert  # noqa: E402

def block(kind, flags, payload=b''):
    header = struct.pack('<BHH', kind, flags, 7 + len(payload)) + payload
    return struct.pack('<H', zlib.crc32(header) & 0xFFFF) + header


def rar(files):
    data = b'Rar!\x1a\x07\0' + block(0x73, 0, bytes(6))
    for path, body in files:
        name = path.encode('ascii')
        header = struct.pack('<IIBIIBBHI', len(body), len(body), 3,
                             zlib.crc32(body), 0, 20, 0x30, len(name), 0o100644)
        data += block(0x74, 0x8000, header + name) + body
    return data + block(0x7B, 0)


def create():
    with tempfile.TemporaryDirectory() as temporary:
        source = Path(temporary) / 'layered-demo'
        convert(DESTINATION / 'layered-demo.pngRemix', source)
        files = [(f'Demo/{path.relative_to(source).as_posix()}', path.read_bytes())
                for path in sorted(source.rglob('*')) if path.is_file()]
        DESTINATION.mkdir(parents=True, exist_ok=True)
        (DESTINATION / 'layered-package.rar').write_bytes(rar(files))
        with ZipFile(DESTINATION / 'layered-package.zip', 'w', compression=ZIP_DEFLATED) as archive:
            for path, body in files:
                archive.writestr(path, body)


if __name__ == '__main__':
    create()
