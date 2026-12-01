#!/usr/bin/env node
'use strict';

/**
 * Verifies update-check normalization + strict latest_version_code gating.
 *
 * Usage:
 *   node scripts/verify-update-check.js
 *   node scripts/verify-update-check.js --installed=16
 */

const {
  applyVersionGate,
  isOutdated,
  parseUpdateCheckResponse,
} = require('../lib/parseUpdateCheckResponse');

const BASE =
  (process.env.EXPO_PUBLIC_API_URL || 'https://api.osmanitv.com').replace(/\/+$/, '');

function arg(name, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : fallback;
}

function assert(label, cond) {
  if (!cond) {
    console.error('FAIL:', label);
    process.exitCode = 1;
    return false;
  }
  console.log('PASS:', label);
  return true;
}

function unitTests() {
  const latest = 16;
  const basePayload = {
    decision: 'FORCE',
    source: 'apk',
    latest_version_code: latest,
    latest_version_name: '1.6.0',
    force_update: true,
    soft_update: true,
    apk_url: 'https://osmanitv.b-cdn.net/builds/test.apk',
  };

  const v14 = parseUpdateCheckResponse(basePayload, { installedVersionCode: 14 });
  assert('v14 outdated → FORCE', v14?.decision === 'FORCE');

  const v15 = parseUpdateCheckResponse(basePayload, { installedVersionCode: 15 });
  assert('v15 outdated → FORCE', v15?.decision === 'FORCE');

  const v16 = parseUpdateCheckResponse(basePayload, { installedVersionCode: 16 });
  assert('v16 on latest → NONE (admin FORCE ignored)', v16?.decision === 'NONE');

  const v21 = parseUpdateCheckResponse(basePayload, { installedVersionCode: 21 });
  assert('v21 on latest → NONE (admin FORCE ignored)', v21?.decision === 'NONE');

  const v20Soft = parseUpdateCheckResponse(
    { ...basePayload, decision: 'SOFT', force_update: false, latest_version_code: 21 },
    { installedVersionCode: 20 },
  );
  assert('v20 below latest 21 + admin SOFT → SOFT', v20Soft?.decision === 'SOFT');

  const v21Latest = parseUpdateCheckResponse(
    { ...basePayload, decision: 'SOFT', force_update: false, latest_version_code: 21 },
    { installedVersionCode: 21 },
  );
  assert('v21 on latest 21 + admin SOFT → NONE', v21Latest?.decision === 'NONE');

  assert('v20 below v21 outdated', isOutdated(20, 21) === true);
  assert('v21 not outdated vs 21', isOutdated(21, 21) === false);

  assert('isOutdated(14,16)', isOutdated(14, 16) === true);
  assert('isOutdated(16,16)', isOutdated(16, 16) === false);
  assert('isOutdated(17,16)', isOutdated(17, 16) === false);

  const gated = applyVersionGate({
    decision: 'FORCE',
    installedVersionCode: 16,
    latestVersionCode: 16,
  });
  assert('applyVersionGate suppresses FORCE on latest', gated.decision === 'NONE');

  // Production-shaped body (version_code as latest alias)
  const prodShape = parseUpdateCheckResponse(
    {
      decision: 'NONE',
      source: 'apk',
      version_code: 16,
      version_name: '1.6.0',
      soft_update: true,
    },
    { installedVersionCode: 14 },
  );
  assert('prod shape v14 → SOFT', prodShape?.decision === 'SOFT');
  assert('prod shape latest parsed as 16', prodShape?.latestVersionCode === 16);

  const prodV16 = parseUpdateCheckResponse(
    {
      decision: 'NONE',
      source: 'apk',
      version_code: 16,
      force_update: true,
    },
    { installedVersionCode: 16 },
  );
  assert('prod shape v16 → NONE', prodV16?.decision === 'NONE');

  const adminOffPlay = parseUpdateCheckResponse(
    {
      decision: 'NONE',
      source: 'play',
      soft_update: false,
      force_update: false,
      latest_version_code: 24,
      playstore_url: 'https://play.google.com/store/apps/details?id=com.burudanitv.app',
    },
    { installedVersionCode: 19 },
  );
  assert('admin OFF + play metadata → NONE (no silent popup)', adminOffPlay?.decision === 'NONE');

  const adminOnPlay = parseUpdateCheckResponse(
    {
      decision: 'SOFT',
      source: 'play',
      soft_update: true,
      latest_version_code: 24,
      playstore_url: 'https://play.google.com/store/apps/details?id=com.burudanitv.app',
    },
    { installedVersionCode: 19 },
  );
  assert('admin ON soft v19 → SOFT', adminOnPlay?.decision === 'SOFT');

  const v24Gate = parseUpdateCheckResponse(
    {
      decision: 'SOFT',
      soft_update: true,
      latest_version_code: 24,
      playstore_url: 'https://play.google.com/store/apps/details?id=com.burudanitv.app',
    },
    { installedVersionCode: 24 },
  );
  assert('v24 hard gate → NONE even if admin SOFT', v24Gate?.decision === 'NONE');
  assert('v24 self-listing does not set migration', v24Gate?.playStoreMigration !== true);

  const v24SelfLatest25 = parseUpdateCheckResponse(
    {
      decision: 'SOFT',
      soft_update: true,
      source: 'play',
      latest_version_code: 25,
      playstore_url: 'https://play.google.com/store/apps/details?id=com.burudanitv.app',
    },
    { installedVersionCode: 24 },
  );
  assert('v24 self Play listing still suppressed', v24SelfLatest25?.decision === 'NONE');

  const v24Apk = parseUpdateCheckResponse(
    {
      decision: 'SOFT',
      soft_update: true,
      source: 'apk',
      latest_version_code: 25,
      apk_url: 'https://osmanitv.b-cdn.net/builds/one.apk',
    },
    { installedVersionCode: 24 },
  );
  assert('v24 Osmani TV One APK update still suppressed', v24Apk?.decision === 'NONE');

  const v24Two = parseUpdateCheckResponse(
    {
      decision: 'SOFT',
      source: 'play',
      soft_update: true,
      latest_version_code: 25,
      apk_url: 'https://osmanitv.b-cdn.net/builds/one.apk',
      playstore_url: 'https://play.google.com/store/apps/details?id=com.osmanitv.app',
      auto_download: true,
    },
    { installedVersionCode: 24 },
  );
  assert('v24 Two Play promotion → SOFT', v24Two?.decision === 'SOFT');
  assert('v24 Two promotion strips One APK', v24Two?.apkUrl === '' && v24Two?.apk_url === '');
  assert('v24 Two promotion disables auto download', v24Two?.autoDownload === false);
  assert(
    'v24 Two promotion keeps Two listing',
    String(v24Two?.playStoreUrl).includes('id=com.osmanitv.app'),
  );
  assert('v24 Two promotion marked migration', v24Two?.playStoreMigration === true);

  const v24TwoSameLatest = parseUpdateCheckResponse(
    {
      decision: 'SOFT',
      soft_update: true,
      latest_version_code: 24,
      playstore_url: 'https://play.google.com/store/apps/details?id=com.osmanitv.app',
    },
    { installedVersionCode: 24 },
  );
  assert('v24 Two promotion allowed when latest stays 24', v24TwoSameLatest?.decision === 'SOFT');

  const v24TwoOff = parseUpdateCheckResponse(
    {
      decision: 'NONE',
      soft_update: false,
      force_update: false,
      latest_version_code: 25,
      playstore_url: 'https://play.google.com/store/apps/details?id=com.osmanitv.app',
    },
    { installedVersionCode: 24 },
  );
  assert('v24 Two listing with admin OFF → NONE', v24TwoOff?.decision === 'NONE');

  const v16Two = parseUpdateCheckResponse(
    {
      decision: 'SOFT',
      source: 'play',
      soft_update: true,
      latest_version_code: 24,
      apk_url: '',
      playstore_url: 'https://play.google.com/store/apps/details?id=com.osmanitv.app',
    },
    { installedVersionCode: 16 },
  );
  assert('v16 Two Play promotion → SOFT', v16Two?.decision === 'SOFT');
  assert(
    'v16 Two promotion keeps Two listing',
    String(v16Two?.playStoreUrl).includes('id=com.osmanitv.app'),
  );
  assert('v16 Two promotion has no apk', v16Two?.apkUrl === '');

  const liveCrossApp = {
    decision: 'NONE',
    source: 'apk',
    apk_url: 'https://osmanitv.b-cdn.net/builds/one.apk',
    playstore_url: '',
    soft_update: false,
    force_update: false,
    update_mode: 'none',
    version_code: 24,
    package_name: 'com.osmanitv.app',
    install_mode: 'cross_app',
    cross_app_promotion: true,
    update_target_reason: 'cross_app_not_inplace',
    notice: 'Habari',
    update_title: 'Osmani TV Two',
  };
  const v24Cross = parseUpdateCheckResponse(liveCrossApp, { installedVersionCode: 24 });
  assert('v24 cross-app with apk stays dismissible SOFT', v24Cross?.decision === 'SOFT');
  assert('v24 cross-app does not require a higher One version', v24Cross?.playStoreMigration === true);
  assert(
    'v24 cross-app keeps the Two listing as fallback',
    String(v24Cross?.playStoreUrl) === 'https://play.google.com/store/apps/details?id=com.osmanitv.app',
  );
  assert(
    'v24 cross-app keeps the promotional APK',
    v24Cross?.apkUrl === 'https://osmanitv.b-cdn.net/builds/one.apk' && v24Cross?.autoDownload === false,
  );
  assert('v24 cross-app with apk is not forced', v24Cross?.crossAppForce !== true);
  assert('v24 cross-app keeps the backend notice', v24Cross?.notice === 'Habari');

  const v24CrossForce = parseUpdateCheckResponse(
    { ...liveCrossApp, force_update: true, dismissible: false, cancelable: false },
    { installedVersionCode: 24 },
  );
  assert('v24 forced cross-app → FORCE', v24CrossForce?.decision === 'FORCE');
  assert('v24 forced cross-app keeps the promotional APK', v24CrossForce?.apkUrl === liveCrossApp.apk_url);
  assert('v24 forced cross-app is not dismissible', v24CrossForce?.crossAppForce === true);

  const v24CrossNoApk = parseUpdateCheckResponse(
    { ...liveCrossApp, apk_url: '', dismissible: true, cancelable: true },
    { installedVersionCode: 24 },
  );
  assert('v24 cross-app without apk → PLAY_STORE', v24CrossNoApk?.decision === 'PLAY_STORE');
  assert('v24 cross-app without apk has no download', v24CrossNoApk?.apkUrl === '');

  const v24CrossSameLatest = parseUpdateCheckResponse(
    { ...liveCrossApp, latest_version_code: 24, apk_url: '', dismissible: false, cancelable: false },
    { installedVersionCode: 24 },
  );
  assert('v24 forced cross-app allowed when latest stays 24', v24CrossSameLatest?.decision === 'FORCE');

  const v16Cross = parseUpdateCheckResponse(liveCrossApp, { installedVersionCode: 16 });
  assert('v16 cross-app payload stays on existing decision', v16Cross?.decision === 'NONE');
  const v23Cross = parseUpdateCheckResponse(
    { ...liveCrossApp, apk_url: '' },
    { installedVersionCode: 23 },
  );
  assert('v23 cross-app payload stays on existing decision', v23Cross?.decision === 'NONE');

  const v24OtherPackage = parseUpdateCheckResponse(
    { ...liveCrossApp, package_name: 'com.burudanitv.app', apk_url: '' },
    { installedVersionCode: 24 },
  );
  assert('v24 cross-app for One package stays suppressed', v24OtherPackage?.decision === 'NONE');

  const v23Gate = parseUpdateCheckResponse(
    {
      decision: 'SOFT',
      soft_update: true,
      latest_version_code: 24,
      playstore_url: 'https://play.google.com/store/apps/details?id=com.burudanitv.app',
    },
    { installedVersionCode: 23 },
  );
  assert('v23 below 24 → SOFT', v23Gate?.decision === 'SOFT');
}

async function fetchUpdateCheck(installed, pkg) {
  const qs = new URLSearchParams({
    platform: 'android',
    package: pkg,
    version_code: String(installed),
    version_name: '1.6.0',
  });
  const url = `${BASE}/api/update-check?${qs.toString()}`;
  const res = await fetch(url);
  const body = await res.json().catch(() => null);
  return { url, status: res.status, body };
}

async function verifyPublishedTargetRange() {
  const latest = 21;
  const belowLatest = [16, 17, 18, 19, 20];
  const onLatest = 21;
  console.log(`\n[live API] published target (simulated latest_version_code=${latest})`);
  for (const installed of [...belowLatest, onLatest]) {
    const { status, body } = await fetchUpdateCheck(installed, 'com.burudanitv.app');
    if (!body) {
      assert(`live API body for v${installed}`, false);
      continue;
    }
    const adminOn =
      body.soft_update === true ||
      body.force_update === true ||
      ['SOFT', 'FORCE', 'PLAY_STORE'].includes(String(body.decision || '').toUpperCase());
    const simulated = { ...body, latest_version_code: latest, version_code: latest };
    const out = parseUpdateCheckResponse(simulated, { installedVersionCode: installed });
    if (installed < latest && adminOn) {
      assert(`v${installed} below ${latest} → update UI when admin SOFT`, out?.decision !== 'NONE');
      console.log(`  v${installed} HTTP ${status} → decision=${out?.decision} latest=${out?.latestVersionCode}`);
    } else if (installed >= latest && !(body.cross_app_promotion === true && installed >= 24)) {
      assert(`v${installed} on latest → NONE`, out?.decision === 'NONE');
      console.log(`  v${installed} HTTP ${status} → decision=${out?.decision} latest=${out?.latestVersionCode}`);
    } else {
      console.log(`  v${installed} HTTP ${status} → decision=${out?.decision} latest=${out?.latestVersionCode} (admin off)`);
    }
  }

  console.log('\n[live API] raw backend (no client gate simulation)');
  for (const installed of [20, 21]) {
    const { status, body } = await fetchUpdateCheck(installed, 'com.burudanitv.app');
    if (!body) continue;
    const out = parseUpdateCheckResponse(body, { installedVersionCode: installed });
    console.log(
      `  v${installed} raw latest=${out?.latestVersionCode} decision=${out?.decision} (admin=${body.decision})`,
    );
    if (
      installed >= (out?.latestVersionCode ?? 0) &&
      out?.latestVersionCode > 0 &&
      body.cross_app_promotion !== true
    ) {
      assert(`v${installed} raw on-or-above parsed latest → NONE`, out?.decision === 'NONE');
    }
  }
}

async function main() {
  console.log('[verify-update-check] strict latest_version_code gate\n');
  unitTests();
  await verifyPublishedTargetRange();

  const installed = Number(arg('installed', '24'));
  console.log('\n[live API] installed:', installed, 'base:', BASE);
  for (const pkg of ['com.burudanitv.app']) {
    const { status, body } = await fetchUpdateCheck(installed, pkg);
    if (!body) continue;
    const out = parseUpdateCheckResponse(body, { installedVersionCode: installed });
    console.log(`  ${pkg} HTTP ${status} → decision=${out?.decision} latest=${out?.latestVersionCode} store=${out?.playStoreUrl} apk=${out?.apkUrl || ''}`);
    if (installed === 24 && body.cross_app_promotion === true && body.install_mode === 'cross_app') {
      const forced =
        body.force_update === true ||
        body.force === true ||
        String(body.update_mode || '').toLowerCase() === 'force' ||
        body.dismissible === false ||
        body.cancelable === false;
      const apk = String(body.apk_url || body.promo_apk_url || body.cross_app_apk_url || '').trim();
      if (forced) assert('live v24 forced cross-app → FORCE', out?.decision === 'FORCE');
      else if (apk) assert('live v24 cross-app apk → SOFT', out?.decision === 'SOFT');
      else assert('live v24 cross-app without apk → PLAY_STORE', out?.decision === 'PLAY_STORE');
      assert(
        'live v24 cross-app store is Osmani TV Two',
        String(out?.playStoreUrl).includes('id=com.osmanitv.app'),
      );
      if (apk && !/play\.google\.com|market:\/\//i.test(apk)) {
        assert('live v24 cross-app keeps promotional apk', out?.apkUrl === apk);
      } else {
        assert('live v24 cross-app has no apk', !out?.apkUrl);
      }
    }
  }
}

main().catch((e) => {
  console.error('[verify-update-check] fatal:', e?.message ?? e);
  process.exitCode = 1;
});
