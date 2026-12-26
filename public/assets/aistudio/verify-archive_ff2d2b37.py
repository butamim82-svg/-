import sys, json, hashlib, tarfile, pathlib, posixpath, re

archive, destination, report_path = map(pathlib.Path, sys.argv[1:4])
destination.mkdir(mode=0o700, exist_ok=False)
observed, manifest, caddy, roles, snapshot = {}, None, None, None, None
selected = {'database/production.dump', 'database/snapshot.json'}
allowed = {'database', 'release', 'etc', 'state', 'runtime', 'certificates', 'metadata', 'file-manifest.json'}

def safe_path(name):
    if '\\' in name or ':' in name or name.startswith('/'):
        raise ValueError('unsafe archive path')
    name = name.rstrip('/')
    parts = pathlib.PurePosixPath(name).parts
    if not parts or parts[0] != 'production' or '..' in parts:
        raise ValueError('unexpected archive root')
    rel = '/'.join(parts[1:])
    if rel and rel.split('/')[0] not in allowed:
        raise ValueError('unexpected payload directory')
    return rel

with tarfile.open(archive, 'r|gz') as source:
    for entry in source:
        rel = safe_path(entry.name)
        if entry.isdir():
            continue
        if rel in observed:
            raise ValueError('duplicate archive entry')
        if entry.issym():
            target = entry.linkname
            resolved = posixpath.normpath(posixpath.join(posixpath.dirname(rel), target))
            if target.startswith('/') or '\\' in target or ':' in target or resolved == '..' or resolved.startswith('../'):
                raise ValueError('unsafe symbolic link')
            observed[rel] = {'type': 'symlink', 'target': target, 'mode': entry.mode}
            continue
        if not entry.isfile():
            raise ValueError('unsupported archive entry')
        stream = source.extractfile(entry)
        digest, total, captured = hashlib.sha256(), 0, bytearray()
        capture = rel in {'file-manifest.json', 'etc/caddy/Caddyfile', 'database/roles.sql', 'database/snapshot.json'}
        output = None
        if rel in selected:
            target = destination / rel
            target.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
            output = target.open('xb')
        try:
            while True:
                data = stream.read(1024 * 1024)
                if not data:
                    break
                total += len(data)
                digest.update(data)
                if capture:
                    if total > 20 * 1024 * 1024:
                        raise ValueError('oversized metadata')
                    captured.extend(data)
                if output:
                    output.write(data)
        finally:
            if output:
                output.close()
        if total != entry.size:
            raise ValueError('archive entry length mismatch')
        observed[rel] = {'bytes': total, 'mode': entry.mode, 'sha256': digest.hexdigest()}
        if rel == 'file-manifest.json':
            manifest = json.loads(captured)
        elif rel == 'etc/caddy/Caddyfile':
            caddy = captured.decode()
        elif rel == 'database/roles.sql':
            roles = captured.decode()
        elif rel == 'database/snapshot.json':
            snapshot = json.loads(captured)

if not manifest or not snapshot or not caddy or not roles:
    raise ValueError('required archive metadata missing')
expected = {item['path']: {k:v for k,v in item.items() if k != 'path'} for item in manifest['files']}
actual = {key: value for key, value in observed.items() if key != 'file-manifest.json'}
if expected != actual:
    raise ValueError('payload file hashes, sizes, links or modes differ from manifest')
if re.search(r'staging|^\s*import\s+', caddy, re.I|re.M) or not re.search(r'^alhadeera\.com\s*\{', caddy, re.M):
    raise ValueError('production-only proxy scope mismatch')
if re.findall(r'CREATE ROLE "([^"]+)"', roles) != ['alhadeera_pilot_owner', 'alhadeera_pilot_web']:
    raise ValueError('unexpected database roles')
if any('alhadeera-staging' in rel for rel in observed):
    raise ValueError('staging file path included')
if any(rel.startswith('release/app/var/') and rel != 'release/app/var/google-maps-api-key.txt' for rel in observed):
    raise ValueError('unexpected release runtime file')
if snapshot['database']['name'] != 'alhadeera_pilot' or snapshot['schemas'] != ['pilot', 'public']:
    raise ValueError('database scope mismatch')
if observed['database/production.dump']['sha256'] != snapshot['archiveSha256']:
    raise ValueError('database archive checksum mismatch')
with archive.open('rb') as handle:
    archive_hash = hashlib.file_digest(handle, 'sha256').hexdigest()
report = {'verified': True, 'verifiedAt': __import__('datetime').datetime.now(__import__('datetime').timezone.utc).isoformat(),
          'filesVerified': len(actual), 'fileHashesSizesModesAndLinksMatched': True, 'plaintextSha256': archive_hash,
          'stagingIncluded': False, 'productionRolesOnly': True, 'productionProxyOnly': True,
          'databaseDumpChecksumVerified': True, 'snapshotAt': snapshot['snapshotAt'],
          'releaseId': snapshot['releaseId'], 'schemaVersion': snapshot['schemaVersion'],
          'fullPayloadExtracted': False, 'extractedForVerification': sorted(selected)}
report_path.write_text(json.dumps(report, indent=2), encoding='utf8')
print(json.dumps(report))
