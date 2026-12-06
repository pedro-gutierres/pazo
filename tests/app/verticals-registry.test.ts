import assert from 'node:assert/strict';
import test from 'node:test';
import * as v from 'valibot';
import {
  getGrowthAddon,
  getVertical,
  listRegisteredGrowthAddons,
  listVerticals,
  VERTICALS_REGISTRY,
} from '../../src/app/verticals-registry';
import {
  GROWTH_ADDON_IDS,
  getClientVertical,
  isAddonId,
  isGrowthAddonId,
  isVerticalId,
  listClientVerticals,
  listGrowthAddons,
  VERTICAL_IDS,
} from '../../src/shared/vertical-contract';

test('Registro de verticais: todo tipo declarado em VERTICAL_IDS cumpre o contrato', () => {
  const registered = listVerticals();
  assert.deepEqual(
    registered.map((item) => item.id),
    [...VERTICAL_IDS],
  );

  for (const id of VERTICAL_IDS) {
    const def = getVertical(id);
    const clientDef = getClientVertical(id);
    assert.equal(def, VERTICALS_REGISTRY[id]);
    assert.equal(def.id, clientDef.id);
    assert.equal(def.name, clientDef.name);
    assert.ok(def.name.trim().length > 0);
    assert.ok(def.vocabulary.catalogLabel.trim().length > 0);
    assert.ok(def.vocabulary.operationLabel.trim().length > 0);
    assert.ok(def.catalogItemTypes.length > 0);
    assert.ok(def.menu.length > 0);
    assert.ok(def.overviewCards.length > 0);
    assert.ok(def.nicheTemplates.length > 0);
    assert.ok(def.aiTools.length > 0);
    assert.ok(def.readinessItems.length > 0);
    assert.equal(typeof def.catalog.buildDetailStatements, 'function');
    assert.ok(
      def.catalog.referencingSql.includes('?1') && def.catalog.referencingSql.includes('?2'),
    );
    assert.equal(typeof def.asksSoloOrTeam, 'boolean');

    // Esquema Valibot aceita o objeto vazio (padrões do tipo)
    const parsed = v.safeParse(def.attendanceSchema, {});
    assert.equal(parsed.success, true, `attendanceSchema de '${id}' deve aceitar defaults`);

    // Instruções da IA respondem tanto para sozinho quanto para equipe
    const soloPrompt = def.buildPromptInstructions({
      isTeam: false,
      vocabulary: def.vocabulary,
      attendanceConfig: {},
    });
    const teamPrompt = def.buildPromptInstructions({
      isTeam: true,
      vocabulary: def.vocabulary,
      attendanceConfig: {},
    });
    assert.ok(soloPrompt.trim().length > 10);
    assert.ok(teamPrompt.trim().length > 10);
  }
});

test('Registro de verticais: ferramentas de crescimento e type guards', () => {
  assert.deepEqual(
    listRegisteredGrowthAddons().map((item) => item.id),
    [...GROWTH_ADDON_IDS],
  );
  assert.deepEqual(
    listGrowthAddons().map((item) => item.id),
    [...GROWTH_ADDON_IDS],
  );
  assert.deepEqual(
    listClientVerticals().map((item) => item.id),
    [...VERTICAL_IDS],
  );

  for (const addon of GROWTH_ADDON_IDS) {
    assert.equal(getGrowthAddon(addon).id, addon);
    assert.equal(isGrowthAddonId(addon), true);
    assert.equal(isAddonId(addon), true);
  }

  for (const id of VERTICAL_IDS) {
    assert.equal(isVerticalId(id), true);
    assert.equal(isAddonId(id), true);
    assert.equal(isGrowthAddonId(id), false);
  }

  assert.equal(isVerticalId('unknown'), false);
  assert.equal(isAddonId('unknown'), false);
});
