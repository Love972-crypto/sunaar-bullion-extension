import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('checked-in n8n workflow is inactive and contains no instance credential ID', async () => {
  const [workflowText, generator] = await Promise.all([
    readFile(new URL('../n8n/sunaar-bullion-secure-collector.workflow.json', import.meta.url), 'utf8'),
    readFile(new URL('../scripts/generate-n8n-collector.mjs', import.meta.url), 'utf8'),
  ]);
  const workflow = JSON.parse(workflowText);
  const googleNodes = workflow.nodes.filter((node) => node.type === 'n8n-nodes-base.googleSheets');

  assert.equal(workflow.active, false);
  assert.equal(workflow.meta?.templateCredsSetupCompleted, false);
  assert.ok(googleNodes.length > 0);
  assert.equal(googleNodes.some((node) => node.credentials), false);
  assert.doesNotMatch(workflowText, /kjcHCH95fl5xxQp4/);
  assert.doesNotMatch(generator, /kjcHCH95fl5xxQp4/);
  assert.match(generator, /SUNAAR_GOOGLE_SHEETS_CREDENTIAL_ID/);
});
