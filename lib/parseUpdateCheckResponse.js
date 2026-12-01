/**
 * Normalizes production /api/update-check JSON into the shape expected by
 * lib/updateClient.js and the osmani-update native module.
 *
 * Version gate (authoritative):
 *   popup / force lock ONLY when installed_version_code < latest_version_code
 *   installed_version_code >= PUBLISHED_PLAY_VERSION_CODE → never show (Play v24+)
 *   EXCEPTION: an Admin Play Store promotion whose listing is Osmani TV Two
 *   (com.osmanitv.app) is not part of the Osmani TV One version ladder. That
 *   promotion must still reach Version 24, including when the backend marks
 *   install_mode=cross_app / cross_app_promotion and Version 24 is already
 *   the latest Osmani TV One build. It never carries an Osmani TV One APK.
 * Admin SOFT/FORCE toggles never affect installs already on latest_version_code.
 */

/** Play Store production target — installs at or above this never see update UI. */
export const PUBLISHED_PLAY_VERSION_CODE = 24;

/** Osmani TV Two application id. Promotion target only — this app does not query it. */
export const OSMANI_TV_TWO_PACKAGE = 'com.osmanitv.app';

export const OSMANI_TV_TWO_PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=com.osmanitv.app';

const DEFAULT_PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=com.burudanitv.app';

function pickString(obj, ...keys) {
  if (!obj || typeof obj !== 'object') return '';
  for (const k of keys) {
    if (!Object.prototype.hasOwnProperty.call(obj, k) || obj[k] == null) continue;
    const v = String(obj[k]).trim();
    if (v) return v;
  }
  return '';
}

function pickInt(obj, ...keys) {
  if (!obj || typeof obj !== 'object') return 0;
  for (const k of keys) {
    if (!Object.prototype.hasOwnProperty.call(obj, k) || obj[k] == null) continue;
    const n = Number(obj[k]);
    if (Number.isFinite(n)) return Math.trunc(n);
  }
  return 0;
}

function pickBool(obj, ...keys) {
  if (!obj || typeof obj !== 'object') return null;
  for (const k of keys) {
    if (!Object.prototype.hasOwnProperty.call(obj, k) || obj[k] == null) continue;
    const v = obj[k];
    if (v === true || v === 1) return true;
    if (v === false || v === 0) return false;
    if (typeof v === 'string') {
      const t = v.trim().toLowerCase();
      if (['1', 'true', 'yes', 'on'].includes(t)) return true;
      if (['0', 'false', 'no', 'off', ''].includes(t)) return false;
    }
  }
  return null;
}

function normalizeDecision(raw) {
  const d = String(raw ?? 'NONE').trim().toUpperCase();
  if (d === 'SOFT') return 'SOFT';
  if (d === 'FORCE' || d === 'FORCED' || d === 'HARD') return 'FORCE';
  if (d === 'PLAY_STORE' || d === 'PLAYSTORE' || d === 'STORE') return 'PLAY_STORE';
  return 'NONE';
}

function isPlayStoreUrl(url) {
  const s = String(url ?? '').trim().toLowerCase();
  return s.includes('play.google.com/') || s.startsWith('market://');
}

/** True when the URL is a Play / market listing for Osmani TV Two specifically. */
export function isOsmaniTvTwoStoreUrl(url) {
  const s = String(url ?? '').trim();
  if (!s || !isPlayStoreUrl(s)) return false;
  const escaped = OSMANI_TV_TWO_PACKAGE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:\\?|&)id=${escaped}(?:&|#|$)`, 'i').test(s);
}

export function playStoreUrlFromInfo(info) {
  if (!info || typeof info !== 'object') return '';
  const direct = pickString(info, 'playStoreUrl', 'play_store_url', 'playstore_url');
  if (direct) return direct;
  const apk = pickString(info, 'apkUrl', 'apk_url', 'download_url', 'downloadUrl');
  return isPlayStoreUrl(apk) ? apk : '';
}

export function isOsmaniTvTwoPlayStorePromotion(info) {
  return isOsmaniTvTwoStoreUrl(playStoreUrlFromInfo(info));
}

/** Published target from update-check body (latest_version_code, else response version_code). */
export function latestVersionCodeFromBody(body) {
  if (!body || typeof body !== 'object') return 0;
  let latest = pickInt(
    body,
    'latest_version_code',
    'latestVersionCode',
    'target_version_code',
    'targetVersionCode',
    'published_version_code',
    'publishedVersionCode',
  );
  if (latest <= 0) {
    latest = pickInt(body, 'version_code', 'versionCode');
  }
  return latest > 0 ? latest : 0;
}

/** True only when install is strictly below the published latest_version_code. */
export function isOutdated(installedVersionCode, latestVersionCode) {
  const installed = Number(installedVersionCode ?? 0);
  const latest = Number(latestVersionCode ?? 0);
  if (!Number.isFinite(installed) || !Number.isFinite(latest)) return false;
  if (installed <= 0 || latest <= 0) return false;
  return installed < latest;
}

/**
 * Hard gate: installs on latest_version_code never see SOFT/FORCE/PLAY_STORE UI,
 * regardless of admin toggles or global backend decision.
 * Version 24 stays suppressed for Osmani TV One APK / self-listing updates.
 * An Admin listing for Osmani TV Two is exempt. A cross-app APK is a separate
 * package and is kept; a One self-update APK is still removed.
 */
export function applyVersionGate(info) {
  if (!info || typeof info !== 'object') return info;
  const installed = Number(info.installedVersionCode ?? info.installed_version_code ?? 0);
  const latest = Number(
    info.latestVersionCode ?? info.latest_version_code ?? info.serverVersionCodeTarget ?? 0,
  );
  if (Number.isFinite(installed) && installed >= PUBLISHED_PLAY_VERSION_CODE) {
    const raw = info.decision ?? 'NONE';
    if (raw !== 'NONE' && isOsmaniTvTwoPlayStorePromotion(info)) {
      const apk = String(info.apkUrl || info.apk_url || '').trim();
      const crossApp =
        info.crossAppPromotion === true ||
        String(info.installMode || '').toLowerCase() === 'cross_app';
      const keepApk = crossApp && apk && !isPlayStoreUrl(apk);
      return {
        ...info,
        decision: raw,
        apkUrl: keepApk ? apk : '',
        apk_url: keepApk ? apk : '',
        autoDownload: false,
        auto_download: false,
        playStoreMigration: true,
        crossAppForce: info.crossAppForce === true || raw === 'FORCE',
        updateSuppressed: false,
      };
    }
    if (raw !== 'NONE') {
      return {
        ...info,
        decision: 'NONE',
        updateSuppressed: true,
        rawDecision: raw,
        latestVersionCode: Math.max(latest, PUBLISHED_PLAY_VERSION_CODE),
        serverVersionCodeTarget: Math.max(latest, PUBLISHED_PLAY_VERSION_CODE),
      };
    }
    return info;
  }
  if (latest <= 0 || !Number.isFinite(installed) || installed <= 0) return info;
  if (installed >= latest) {
    const raw = info.decision ?? 'NONE';
    if (raw !== 'NONE') {
      return {
        ...info,
        decision: 'NONE',
        updateSuppressed: true,
        rawDecision: raw,
        latestVersionCode: latest,
        serverVersionCodeTarget: latest,
      };
    }
  }
  return info;
}

/**
 * @param {Record<string, unknown>} body Raw update-check JSON
 * @param {{ installedVersionCode?: number, requestVersionCode?: number }} ctx
 * @returns {Record<string, unknown> | null}
 */
export function parseUpdateCheckResponse(body, ctx = {}) {
  if (!body || typeof body !== 'object') return null;

  const installed = pickInt(
    { installed_version_code: ctx.installedVersionCode },
    'installed_version_code',
  );
  const requestVersion = pickInt(
    { request_version_code: ctx.requestVersionCode },
    'request_version_code',
  );

  const latestVersionCode = latestVersionCodeFromBody(body);

  const minSupportedVersionCode = pickInt(
    body,
    'min_supported_version_code',
    'minSupportedVersionCode',
    'min_version_code',
    'minVersionCode',
  );

  const apkUrl = pickString(
    body,
    'apk_url',
    'apkUrl',
    'download_url',
    'downloadUrl',
    'promo_apk_url',
    'promotional_apk_url',
    'promotion_apk_url',
    'cross_app_apk_url',
  );
  const playStoreUrl = pickString(
    body,
    'play_store_url',
    'playStoreUrl',
    'playstore_url',
    'playstoreUrl',
  );
  const apkUrlIsStore = isPlayStoreUrl(apkUrl);

  const title = pickString(
    body,
    'title',
    'update_title',
    'updateTitle',
    'heading',
  );
  const notice = pickString(
    body,
    'notice',
    'message',
    'update_message',
    'updateMessage',
    'update_notice',
    'updateNotice',
    'body',
  );

  let decision = normalizeDecision(
    pickString(body, 'decision', 'update_decision', 'updateDecision'),
  );

  const forceFlag = pickBool(
    body,
    'force_update',
    'forceUpdate',
    'force_update_enabled',
    'forceUpdateEnabled',
    'forced',
  );
  const softFlag = pickBool(
    body,
    'soft_update',
    'softUpdate',
    'soft_update_enabled',
    'softUpdateEnabled',
  );
  const updateMode = pickString(body, 'update_mode', 'updateMode', 'mode').toLowerCase();

  const installedForCompare =
    installed > 0 ? installed : requestVersion > 0 ? requestVersion : 0;
  const outdated = isOutdated(installedForCompare, latestVersionCode);

  const hasApkDelivery = Boolean(apkUrl) && !apkUrlIsStore;
  const hasStoreDelivery = Boolean(playStoreUrl) || apkUrlIsStore;
  const source = pickString(body, 'source', 'update_source', 'updateSource').toLowerCase();

  const adminUpdateEnabled =
    forceFlag === true ||
    softFlag === true ||
    updateMode === 'force' ||
    updateMode === 'soft' ||
    decision === 'FORCE' ||
    decision === 'SOFT' ||
    decision === 'PLAY_STORE';

  const installMode = pickString(body, 'install_mode', 'installMode').toLowerCase();
  const crossAppFlag = pickBool(body, 'cross_app_promotion', 'crossAppPromotion') === true;
  const targetPackage = pickString(
    body,
    'package_name',
    'packageName',
    'target_package',
    'targetPackage',
  ).toLowerCase();
  // Backend cross-app payload: decision stays NONE and there is no Play URL,
  // because Two is not a newer build of One. Version 24 is already the latest
  // One version, so only this explicit flag may surface the Two listing.
  const crossAppToTvTwo =
    (crossAppFlag || installMode === 'cross_app') &&
    targetPackage === OSMANI_TV_TWO_PACKAGE;
  const v24CrossApp =
    crossAppToTvTwo && installedForCompare >= PUBLISHED_PLAY_VERSION_CODE;
  const cancelable = pickBool(body, 'cancelable');
  const dismissible = pickBool(body, 'dismissible');
  const crossAppForce =
    v24CrossApp &&
    (forceFlag === true ||
      updateMode === 'force' ||
      decision === 'FORCE' ||
      cancelable === false ||
      dismissible === false);

  const storeTarget = playStoreUrl || (apkUrlIsStore ? apkUrl : '');
  const targetsTvTwo = isOsmaniTvTwoStoreUrl(storeTarget) || v24CrossApp;
  // Version 24 is "current" for Osmani TV One. The Two listing is a different app,
  // so the v24 cutoff must not discard an Admin promotion that points at it.
  const v24TvTwoPromotion =
    (isOsmaniTvTwoStoreUrl(storeTarget) &&
      adminUpdateEnabled &&
      installedForCompare >= PUBLISHED_PLAY_VERSION_CODE) ||
    v24CrossApp;

  // Never derive or honor an in-place update when already on latest.
  if (!outdated && !v24TvTwoPromotion) {
    decision = 'NONE';
  } else if (decision === 'NONE' && !v24CrossApp) {
    if (forceFlag === true || updateMode === 'force') {
      decision = 'FORCE';
    } else if (softFlag === true || updateMode === 'soft') {
      decision = 'SOFT';
    } else if (adminUpdateEnabled && source === 'play' && hasStoreDelivery) {
      decision = 'PLAY_STORE';
    } else if (adminUpdateEnabled && hasApkDelivery) {
      decision = 'SOFT';
    } else if (adminUpdateEnabled && hasStoreDelivery) {
      decision = 'PLAY_STORE';
    } else if (adminUpdateEnabled && (source === 'apk' || source === '')) {
      decision = 'SOFT';
    }
  }

  if (v24CrossApp) {
    decision = crossAppForce ? 'FORCE' : hasApkDelivery ? 'SOFT' : 'PLAY_STORE';
  }

  const keepCrossAppApk = v24CrossApp && hasApkDelivery;
  const resolvedStoreUrl = v24CrossApp
    ? (isOsmaniTvTwoStoreUrl(storeTarget) ? storeTarget : OSMANI_TV_TWO_PLAY_STORE_URL)
    : playStoreUrl || (apkUrlIsStore ? apkUrl : '') || DEFAULT_PLAY_STORE_URL;

  const result = {
    decision,
    latestVersionCode,
    latest_version_code: latestVersionCode,
    latestVersionName: pickString(
      body,
      'latest_version_name',
      'latestVersionName',
      'version_name',
      'versionName',
    ),
    minSupportedVersionCode,
    min_supported_version_code: minSupportedVersionCode,
    autoDownload: targetsTvTwo ? false : pickBool(body, 'auto_download', 'autoDownload') === true,
    auto_download: targetsTvTwo ? false : pickBool(body, 'auto_download', 'autoDownload') === true,
    apkUrl: keepCrossAppApk ? apkUrl : targetsTvTwo || apkUrlIsStore ? '' : apkUrl,
    apk_url: keepCrossAppApk ? apkUrl : targetsTvTwo || apkUrlIsStore ? '' : apkUrl,
    apkSha256: pickString(body, 'apk_sha256', 'apkSha256', 'sha256').toLowerCase(),
    apk_sha256: pickString(body, 'apk_sha256', 'apkSha256', 'sha256').toLowerCase(),
    apkSizeBytes: pickInt(body, 'apk_size_bytes', 'apkSizeBytes'),
    playStoreUrl: resolvedStoreUrl,
    play_store_url: resolvedStoreUrl,
    playstore_url: resolvedStoreUrl,
    releaseNotes: pickString(body, 'release_notes', 'releaseNotes'),
    notice,
    title,
    source: keepCrossAppApk
      ? 'apk'
      : v24CrossApp
        ? 'play'
        : source || (hasStoreDelivery ? 'play' : hasApkDelivery ? 'apk' : ''),
    installMode: installMode,
    crossAppPromotion: crossAppFlag,
    crossAppForce,
    targetPackage,
    installedVersionCode: installedForCompare,
    serverVersionCodeTarget: latestVersionCode,
  };

  return applyVersionGate(result);
}

export function mergeUpdateInfo(nativeInfo, normalized) {
  if (!normalized) return nativeInfo;
  const base = nativeInfo && typeof nativeInfo === 'object' ? { ...nativeInfo } : {};
  const merged = { ...base, ...normalized };
  if (!merged.title && normalized.title) merged.title = normalized.title;
  if (!merged.notice && normalized.notice) merged.notice = normalized.notice;

  const installed = Number(merged.installedVersionCode ?? merged.installed_version_code ?? 0);
  const latest = Number(merged.latestVersionCode ?? merged.latest_version_code ?? 0);
  const outdated = isOutdated(installed, latest);

  if (
    outdated &&
    (base.decision === 'NONE' || !base.decision) &&
    normalized.decision &&
    normalized.decision !== 'NONE'
  ) {
    merged.decision = normalized.decision;
    merged.decisionRecovered = true;
  }

  return applyVersionGate(merged);
}
