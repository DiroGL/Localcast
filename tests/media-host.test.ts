import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { capture } from '../packages/streaming/src/process.js';

const host = resolve('tools/media-host/Localcast.MediaHost.exe');
const ffmpeg = resolve('tools/ffmpeg/bin/ffmpeg.exe');
function exists(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
test(
  'Windows terminates the media job after its Node owner is killed',
  {
    skip: process.platform !== 'win32' || !existsSync(host) || !existsSync(ffmpeg),
    timeout: 30000,
  },
  async () => {
    const code = `const {spawn}=require('node:child_process');const child=spawn(process.argv[1],[String(process.pid),process.argv[2],'-hide_banner','-loglevel','error','-re','-f','lavfi','-i','color=size=160x90:rate=10','-progress','pipe:1','-f','null','-'],{windowsHide:true,stdio:['pipe','pipe','pipe']});let ready=false;child.stdout.on('data',()=>{if(!ready){ready=true;console.log(child.pid)}});child.stderr.on('data',data=>process.stderr.write(data));process.stdin.resume();`;
    const owner = spawn(process.execPath, ['-e', code, host, ffmpeg], {
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let hostPid = 0,
      mediaPid = 0,
      diagnostics = '';
    owner.stderr.on('data', (chunk) => {
      diagnostics += chunk.toString();
    });
    try {
      hostPid = await new Promise<number>((done, reject) => {
        const timer = setTimeout(
          () => reject(new Error(diagnostics || 'Media supervisor did not start.')),
          12000,
        );
        owner.stdout.once('data', (chunk) => {
          clearTimeout(timer);
          done(Number(chunk.toString().trim()));
        });
        owner.once('error', reject);
      });
      assert.ok(hostPid > 0);
      const query = `@(Get-CimInstance Win32_Process -Filter 'ParentProcessId = ${hostPid}' | Select-Object -ExpandProperty ProcessId) | ConvertTo-Json -Compress`;
      const result = JSON.parse(
        await capture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query]),
      );
      mediaPid = Array.isArray(result) ? result[0] : result;
      assert.ok(mediaPid > 0, 'Real media child must exist.');
      assert.equal(exists(mediaPid), true);
      owner.kill();
      const deadline = Date.now() + 10000;
      while ((exists(hostPid) || exists(mediaPid)) && Date.now() < deadline) await delay(100);
      assert.equal(exists(mediaPid), false, 'FFmpeg must not remain after its owner dies.');
      assert.equal(exists(hostPid), false, 'Media supervisor must also exit.');
    } finally {
      owner.kill();
      for (const pid of [hostPid, mediaPid]) {
        if (pid && exists(pid)) {
          try {
            process.kill(pid);
          } catch {}
        }
      }
    }
  },
);
