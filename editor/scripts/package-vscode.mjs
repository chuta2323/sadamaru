/** @file @brief Package the built editor as an installable VSIX for review. */
import {copyFile, mkdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';

await mkdir('.pack', {recursive: true});
await copyFile(new URL('../../LICENSE', import.meta.url), new URL('../LICENSE', import.meta.url));
const args = ['exec', '--yes', '--package=@vscode/vsce@3.7.1', '--',
  'vsce', 'package', '--no-dependencies', '--out', '.pack/sadamaru-phase4.vsix'];
const proc = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {stdio: 'inherit', shell: process.platform === 'win32'});
const [exitCode] = await once(proc, 'exit');
process.exitCode = exitCode ?? 1;
