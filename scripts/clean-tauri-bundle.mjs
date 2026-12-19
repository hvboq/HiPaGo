#!/usr/bin/env node
import { existsSync, lstatSync, realpathSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptsDir, '..');
const releaseRoot = resolve(repoRoot, 'src-tauri', 'target', 'release');
const bundleRoot = resolve(releaseRoot, 'bundle');
const relativeBundleRoot = relative(repoRoot, bundleRoot);

if (
  dirname(bundleRoot) !== releaseRoot ||
  relativeBundleRoot === '..' ||
  relativeBundleRoot.startsWith(`..${sep}`) ||
  isAbsolute(relativeBundleRoot)
) {
  throw new Error(`Refusing to clean unexpected path: ${bundleRoot}`);
}

const ancestorDirs = [
  resolve(repoRoot, 'src-tauri'),
  resolve(repoRoot, 'src-tauri', 'target'),
  releaseRoot,
];
for (const dir of ancestorDirs) {
  if (existsSync(dir) && lstatSync(dir).isSymbolicLink()) {
    throw new Error(`Refusing to clean through symbolic link: ${dir}`);
  }
}

if (existsSync(releaseRoot)) {
  const realRepoRoot = realpathSync(repoRoot);
  const realReleaseRoot = realpathSync(releaseRoot);
  const realRelative = relative(realRepoRoot, realReleaseRoot);
  if (
    realRelative === '' ||
    realRelative === '..' ||
    realRelative.startsWith(`..${sep}`) ||
    isAbsolute(realRelative)
  ) {
    throw new Error(`Refusing to clean path outside repository root: ${realReleaseRoot}`);
  }
}

rmSync(bundleRoot, { recursive: true, force: true });
console.log(`Cleaned stale Tauri bundles: ${bundleRoot}`);
