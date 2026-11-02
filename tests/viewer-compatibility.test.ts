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
