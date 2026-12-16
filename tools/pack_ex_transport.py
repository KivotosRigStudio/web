"""Create lossless publication copies of native EX geometry blocks (requires NumPy)."""
import argparse
import concurrent.futures
import fnmatch
import gzip
import hashlib
import json
import os
from pathlib import Path
import struct
import tempfile

import numpy as np

HEADER = struct.Struct('<4sIII')
MAGIC = b'FXT1'
SHUFFLE = 1
XOR = 2
MODES = {'xor-shuffle': XOR | SHUFFLE, 'xor': XOR, 'shuffle': SHUFFLE}


class UnpackableLayout(ValueError):
    """The legacy layout may be read directly, but cannot use this transport."""


def directory(raw):
    end = 4 + struct.unpack_from('<I', raw)[0]
    if end > len(raw) or end % 4:
        raise ValueError('invalid native geometry directory')
    return end, json.loads(raw[4:end])


def view_codes(meta, size):
    """Low two bits hold component count minus one. Upper bits hold backward distance."""
    views = meta['views']
    widths = []
    offset = 0
    for start, length, width in views:
        if start < 0 or start % 4 or length < 0 or length % 4 or start + length > size or width not in (1, 2, 3, 4):
            raise ValueError('invalid geometry view')
        if start != offset:
            raise UnpackableLayout('non-contiguous geometry views')
        widths.append(width if length % (width * 4) == 0 else 1)
        offset += length
    if size != offset:
        raise UnpackableLayout('trailing geometry bytes')

    seen = set()
    distances = [0] * len(views)
    prev = {}
    for frame in meta['frames']:
        current = {}
        for track, indices, *pairs in frame:
            attributes = list(zip(pairs[::2], pairs[1::2], strict=True))
            position = next((v for sem, v in attributes if sem == 0), None)
            if position is None or views[position][1] % 12:
                raise UnpackableLayout('no vertex count for attribute width')
            vertices = views[position][1] // 12
            for semantic, index in [(-1, indices), *attributes]:
                length = views[index][1]
                if semantic == -1:
                    width = 1
                elif vertices and length % (4 * vertices) == 0:
                    width = length // (4 * vertices)
                elif not length and not vertices:
                    width = widths[index]
                else:
                    raise UnpackableLayout('attribute does not fit the vertex count')
                if not 1 <= width <= 4 or length % (4 * width):
                    raise UnpackableLayout('unsupported native attribute width')
                key = (track, semantic, length, width)
                if index not in seen:
                    widths[index] = width
                    previous = prev.get(key)
                    if previous is not None and previous < index:
                        distances[index] = index - previous
                    seen.add(index)
                current[key] = index
        prev = current
    return [(dist << 2) | (width - 1) for dist, width in zip(distances, widths)]


def change_layout(raw, head, views, codes, flags, undo=False):
    source = np.frombuffer(raw, dtype=np.uint8)
    result = source.copy()
    for i, (off, length, _) in enumerate(views):
        if not length:
            continue
        start = head + off
        width = (codes[i] & 3) + 1
        block = source[start:start + length]
        if flags & SHUFFLE and undo:
            block = block.reshape(width, 4, -1).transpose(2, 0, 1).reshape(-1)
        distance = codes[i] >> 2
        if flags & XOR and distance:
            if distance > i or views[i - distance][1] != length:
                raise ValueError('invalid XOR predictor')
            previous = head + views[i - distance][0]
            reference = result if undo else source
            block = np.bitwise_xor(block, reference[previous:previous + length])
        if flags & SHUFFLE and not undo:
            block = block.reshape(-1, width, 4).transpose(1, 2, 0).reshape(-1)
        result[start:start + length] = block
    return result.tobytes()


def transport(raw, head, views, codes, flags):
    # For shuffle only, omit predictor distances (they are ignored by the decoder).
    table = codes if flags & XOR else [c & 3 for c in codes]
    return (HEADER.pack(MAGIC, flags, len(raw), len(views)) + np.asarray(table, dtype='<u4').tobytes()
            + change_layout(raw, head, views, table, flags))


def restore(payload):
    if not payload.startswith(MAGIC):
        return payload
    _, flags, size, count = HEADER.unpack_from(payload)
    base = HEADER.size + count * 4
    if flags not in MODES.values() or len(payload) - base != size:
        raise ValueError('invalid geometry transport header')
    raw = payload[base:]
    head, meta = directory(raw)
    views = meta['views']
    if len(views) != count:
        raise ValueError('incorrect geometry transport view count')
    codes = np.frombuffer(payload, dtype='<u4', count=count, offset=HEADER.size).tolist()
    return change_layout(raw, head, views, codes, flags, undo=True)


def encode(source_gzip, modes, level):
    raw = gzip.decompress(source_gzip)
    head, meta = directory(raw)
    views = meta['views']
    try:
        codes = view_codes(meta, len(raw) - head)
    except UnpackableLayout:
        return source_gzip, 'legacy', hashlib.sha256(raw).hexdigest()
    winner, selected = source_gzip, 'legacy'
    has_prediction = any(code >= 4 for code in codes)
    for mode in modes:
        flags = MODES[mode]
        if flags & XOR and not has_prediction:
            if flags == XOR or 'shuffle' in modes:
                continue
            flags = SHUFFLE
        candidate = gzip.compress(transport(raw, head, views, codes, flags), compresslevel=level, mtime=0)
        if len(candidate) < len(winner):
            winner, selected = candidate, next(name for name, bits in MODES.items() if bits == flags)
    if restore(gzip.decompress(winner)) != raw:
        raise ValueError('geometry round-trip mismatch')
    return winner, selected, hashlib.sha256(raw).hexdigest()


def publish(job):
    source, dest, name, expected_size, modes, level, previous = job
    source_file = source / name
    target_file = dest / name
    original = source_file.read_bytes()
    if len(original) != expected_size:
        raise ValueError('source size changed: ' + name)
    source_hash = hashlib.sha256(original).hexdigest()
    if previous and previous['sourceSHA256'] == source_hash and target_file.is_file():
        if hashlib.sha256(target_file.read_bytes()).hexdigest() == previous['transportSHA256']:
            return previous
    best, mode, raw_hash = encode(original, modes, level)
    target_file.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target_file.parent, prefix='.fx-transport-', delete=False) as f:
        tmp = Path(f.name)
        try:
            f.write(best)
            f.flush()
            os.fchmod(f.fileno(), source_file.stat().st_mode & 0o777)
            os.replace(tmp, target_file)
        finally:
            tmp.unlink(missing_ok=True)
    return {'path': name, 'mode': mode, 'level': level, 'tried': list(modes),
            'sourceBytes': len(original), 'transportBytes': len(best), 'sourceSHA256': source_hash,
            'transportSHA256': hashlib.sha256(best).hexdigest(), 'rawSHA256': raw_hash}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--source', required=True, type=Path, help='Original public/ directory')
    p.add_argument('--output', required=True, type=Path, help='Separate staging root for *.fx.gz')
    p.add_argument('--inventory', required=True, type=Path, help='JSON object mapping published relative paths to bytes')
    p.add_argument('--report', required=True, type=Path, help='Resumable JSON Lines report stored outside the staging root')
    p.add_argument('--only', action='append', default=[], help='Optional relative-path glob, repeatable')
    p.add_argument('--workers', type=int, default=4)
    p.add_argument('--level', type=int, default=6, choices=range(1, 10))
    p.add_argument('--modes', nargs='+', choices=MODES, default=list(MODES))
    a = p.parse_args()
    src, dst = a.source.resolve(), a.output.resolve()
    if src == dst or src in dst.parents or dst in src.parents or a.workers < 1:
        p.error('source and destination must be separate directories and workers must be positive')
    if dst in a.report.resolve().parents:
        p.error('keep the report outside the public staging root')
    all_paths = json.loads(a.inventory.read_text())
    selected = {n: size for n, size in all_paths.items() if n.endswith('.fx.gz')
                and (not a.only or any(fnmatch.fnmatchcase(n, expr) for expr in a.only))}
    if not selected:
        p.error('no matching geometry files')
    if any(Path(n).is_absolute() or '..' in Path(n).parts for n in selected):
        p.error('invalid inventory path')
    prev = {}
    if a.report.is_file():
        for line in a.report.read_text().splitlines():
            try:
                old = json.loads(line)
            except json.JSONDecodeError:
                continue  # A writer may have been interrupted in its final line.
            if old['level'] == a.level and old['tried'] == a.modes:
                prev[old['path']] = old
    jobs = [(src, dst, n, size, tuple(a.modes), a.level, prev.get(n)) for n, size in selected.items()]
    a.report.parent.mkdir(parents=True, exist_ok=True)
    before = after = total = 0
    with a.report.open('a', encoding='utf-8', buffering=1) as report:
        if a.report.stat().st_size:
            report.write('\n')  # Separate a last partial record from the next valid record on resume.
        with concurrent.futures.ProcessPoolExecutor(max_workers=a.workers) as executor:
            for item in executor.map(publish, jobs, chunksize=1):
                total += 1
                before += item['sourceBytes']
                after += item['transportBytes']
                if item != prev.get(item['path']):
                    print(json.dumps(item, separators=(',', ':')), file=report)
                if total % 100 == 0 or total == len(jobs):
                    print(f'{total}/{len(jobs)} blocks: {before} -> {after} bytes', flush=True)


if __name__ == '__main__':
    main()
