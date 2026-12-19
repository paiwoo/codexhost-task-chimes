"""Build from an explicit list. Uses Python's standard library only."""
import base64
import hashlib
import json
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
manifest = json.loads((ROOT / 'manifest.json').read_text('utf-8'))
version = manifest['version']
assert version == json.loads((ROOT / 'package.json').read_text('utf-8'))['version']
assert re.fullmatch(r'\d+\.\d+\.\d+', version) and manifest['id'] == 'task-chimes'
DIST = ROOT / 'dist' / version
assets = [manifest['icon'], *manifest.get('screenshots', [])]
locked = json.loads((ROOT / 'tests' / 'sounds.json').read_text('utf-8'))
tones = [f'{style}/{event}' for style in ('clear', 'soft')
         for event in ('completed', 'approval', 'question', 'failed')]
assert set(tones) == set(locked)
bank = json.loads((ROOT / 'backend' / 'sounds.json').read_text('utf-8'))
assert (bank['rate'], bank['format'], bank['channels']) == (22050, 'pcm_s16le', 1)
for tone in tones:
    style, event = tone.split('/')
    samples = base64.b64decode(bank[style][event], validate=True)
    assert hashlib.sha256(samples).hexdigest() == locked[tone]['pcm'], tone
files = ['manifest.json', 'README.md', 'LICENSE', 'CHANGELOG.md', 'CONTRIBUTING.md', 'backend/index.mjs', 'backend/audio.mjs',
         'backend/events.mjs', 'backend/evidence.mjs', 'backend/recent.mjs', 'backend/windows.mjs', 'backend/macos.mjs',
         'shared/roots.mjs','shared/options.mjs', 'web/index.mjs',
         'desktop/index.js', 'page/index.mjs', 'page/recent.mjs', 'page/labels.mjs', 'page/wav.mjs', 'page/style.css',
         'backend/sounds.json', *assets]
DIST.mkdir(parents=True, exist_ok=True)
archive = DIST / f'task-chimes-{version}.zip'
exemptions = []
for name in files:
    path = ROOT / name
    assert path.resolve().is_relative_to(ROOT) and path.is_file() and not path.is_symlink(), name
    if name in assets:
        image = path.read_bytes()
        assert image.startswith(b'\x89PNG\r\n\x1a\n') and len(image) <= (128 if name == manifest['icon'] else 512) * 1024
        (DIST / path.name).write_bytes(image)
    elif path.suffix in ('.mjs', '.js'):
        source = path.read_text('utf-8')
        assert not re.search(r'\beval\s*\(|\bnew\s+Function\b', source), name
        if re.search(r'\bchild_process\b', source):
            exemptions.append(name)
assert exemptions == ['backend/windows.mjs', 'backend/macos.mjs'], exemptions
with zipfile.ZipFile(archive, 'w') as z:
    for name in sorted(files):
        entry = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
        entry.create_system, entry.external_attr = 3, 0o100644 << 16
        z.writestr(entry, (ROOT / name).read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None and set(z.namelist()) == set(files)
    assert all(z.read(name) == (ROOT / name).read_bytes() for name in files)
checksum = hashlib.sha256(archive.read_bytes()).hexdigest()
(DIST / (archive.name + '.sha256')).write_bytes(f'{checksum}  {archive.name}\n'.encode('ascii'))
print(archive.name, archive.stat().st_size, 'bytes', checksum)
print('Registry manual review required for', ', '.join(exemptions))
