import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { sha256 } from './pilot-deployment.mjs';

export const pilotUnitNames = [
  'alhadeera-pilot.service',
  'alhadeera-pilot-backup.service',
  'alhadeera-pilot-backup.timer',
  'alhadeera-pilot-restore-check.service',
  'alhadeera-pilot-restore-check.timer',
  'alhadeera-pilot-system-backup.service',
  'alhadeera-pilot-system-backup.path',
];

const systemTag = 'alhadeera-system';
export const fullSnapshotId = /^[a-f0-9]{64}$/;

export async function saveResticFiles(runRestic, tag, files) {
  const { stdout } = await runRestic(['backup', '--json', '--tag', tag, ...files]);
  const summaries = stdout.trim().split('\n').map(line => JSON.parse(line)).filter(line => line.message_type === 'summary');
  const shortId = summaries[0]?.snapshot_id;
  if (summaries.length !== 1 || !/^[a-f0-9]{8,64}$/.test(shortId ?? '')) throw Error('backup_snapshot_missing');
  const snapshots = JSON.parse((await runRestic(['snapshots', '--json', shortId])).stdout);
  const snapshot = snapshots[0];
  if (snapshots.length !== 1 || !fullSnapshotId.test(snapshot?.id ?? '') || !snapshot.id.startsWith(shortId) ||
    !snapshot.tags?.includes(tag) || snapshot.paths?.length !== files.length ||
    !files.every(filename => snapshot.paths.includes(filename))) throw Error('backup_snapshot_mismatch');
  return snapshot.id;
}

export async function captureSystemBackup(runRestic, { releaseRoot, releaseId, releaseFiles, settingsFiles, previous }) {
  const fingerprint = async () => {
    const settings = await Promise.all(settingsFiles.map(async filename => {
      const info = await lstat(filename);
      if (!info.isFile()) throw Error('system_backup_settings_invalid');
      return [filename, info.mode & 0o777, sha256(await readFile(filename))];
    }));
    return sha256(JSON.stringify({ releaseId, releaseFiles, settings }));
  };
  const current = await fingerprint();
  if (previous?.fingerprint === current && fullSnapshotId.test(previous.snapshot ?? '')) {
    const snapshots = JSON.parse((await runRestic(['snapshots', '--json', '--tag', systemTag])).stdout);
    if (snapshots.some(snapshot => snapshot.id === previous.snapshot)) return { ...previous, changed: false };
  }
  const files = [path.join(releaseRoot, 'release-manifest.json'),
    ...releaseFiles.map(entry => path.join(releaseRoot, entry.path)), ...settingsFiles];
  const snapshot = await saveResticFiles(runRestic, systemTag, files);
  if (await fingerprint() !== current) throw Error('system_backup_settings_changed');
  return { snapshot, fingerprint: current, releaseId, files: files.length, changed: true };
}
