import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { televisionViewer } from '../apps/server/src/viewer-profile.js';

test('only televisions and explicit TV links receive the classic interface', () => {
  for (const agent of ['Web0S SmartTV Chrome/38', 'LG Browser', 'Tizen SmartTV'])
    assert.equal(televisionViewer(agent, new URLSearchParams()), true);
  for (const agent of ['Chrome/145 Windows', 'Android Pixel 7 Pro', 'Android Samsung Tablet'])
    assert.equal(televisionViewer(agent, new URLSearchParams()), false);
  assert.equal(televisionViewer('Chrome', new URLSearchParams('tv=2')), true);
  assert.equal(televisionViewer('SmartTV', new URLSearchParams('tv=0')), false);
});

test('a Fire TV opening /ver by hand gets the television player, a Fire tablet does not', () => {
  const fireTv = [
    // Silk on a Fire TV Stick 4K and the WebView of a Fire TV Stick (3rd gen).
    'Mozilla/5.0 (Linux; Android 9; AFTMM Build/PS7633) AppleWebKit/537.36 (KHTML, like Gecko) Silk/120.4.1 like Chrome/120.0.6099.230 Safari/537.36',
    'Mozilla/5.0 (Linux; Android 9; AFTSSS Build/PS7633; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.230 Mobile Safari/537.36',
    // Fire TV Stick 4K Max (2nd gen), Fire OS 8.
    'Mozilla/5.0 (Linux; Android 11; AFTKRT Build/RS8101.1849N) AppleWebKit/537.36 (KHTML, like Gecko) Silk/126.3.1 like Chrome/126.0.6478.188 Safari/537.36',
  ];
  for (const agent of fireTv) assert.equal(televisionViewer(agent, new URLSearchParams()), true);
  const tablet =
    'Mozilla/5.0 (Linux; Android 11; KFTRWI) AppleWebKit/537.36 (KHTML, like Gecko) Silk/120.4.1 like Chrome/120.0.6099.230 Safari/537.36';
  assert.equal(televisionViewer(tablet, new URLSearchParams()), false);
  assert.equal(televisionViewer(fireTv[0], new URLSearchParams('tv=0')), false);
});

test('television entry point keeps ES5 syntax and contains no module imports', async () => {
  const text = await readFile('apps/web/public/viewer/viewer.js', 'utf8');
  const tree = ts.createSourceFile('viewer.js', text, ts.ScriptTarget.ES5, true, ts.ScriptKind.JS);
  const inspect = (node: ts.Node) => {
    assert.equal(
      ts.isArrowFunction(node) ||
        ts.isClassDeclaration(node) ||
        ts.isTemplateExpression(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isImportDeclaration(node) ||
        ts.isExportDeclaration(node) ||
        ts.isAwaitExpression(node) ||
        ts.isSpreadElement(node),
      false,
      `modern syntax: ${ts.SyntaxKind[node.kind]}`,
    );
    if (ts.isVariableDeclarationList(node))
      assert.equal(node.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const), 0);
    if (ts.isCallExpression(node) || ts.isNewExpression(node))
      assert.equal(Boolean(node.arguments?.hasTrailingComma), false);
    if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node))
      assert.equal(Boolean(node.parameters.hasTrailingComma), false);
    ts.forEachChild(node, inspect);
  };
  inspect(tree);
});

test('native subtitle selection ignores metadata tracks when matching the selected language', async () => {
  const source = await readFile('apps/web/public/viewer/viewer.js', 'utf8');
  const tree = ts.createSourceFile(
    'viewer.js',
    source,
    ts.ScriptTarget.ES5,
    true,
    ts.ScriptKind.JS,
  );
  let apply: ts.FunctionDeclaration | undefined;
  const find = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'applyTracks') apply = node;
    ts.forEachChild(node, find);
  };
  find(tree);
  assert.ok(apply);
  const invoke = new Function(
    'state',
    'video',
    'hls',
    'compatibilityStream',
    'lastAudio',
    `${apply.getText(tree)}\napplyTracks();`,
  );
  const video = {
    muted: false,
    audioTracks: [],
    textTracks: [
      { kind: 'metadata', mode: 'hidden' },
      { kind: 'subtitles', mode: 'disabled' },
      { kind: 'subtitles', mode: 'disabled' },
    ],
  };
  const playback = {
    audio: null,
    audioTracks: [],
    subtitle: 7 as number | null,
    subtitleTracks: [
      { index: 4, supported: true, bitmap: false },
      { index: 6, supported: true, bitmap: true },
      { index: 7, supported: true, bitmap: false },
    ],
  };
  invoke({ playback }, video, null, false, undefined);
  assert.deepEqual(
    video.textTracks.map((track) => track.mode),
    ['hidden', 'disabled', 'showing'],
  );
  playback.subtitle = null;
  invoke({ playback }, video, null, false, null);
  assert.deepEqual(
    video.textTracks.map((track) => track.mode),
    ['hidden', 'disabled', 'disabled'],
  );
});
