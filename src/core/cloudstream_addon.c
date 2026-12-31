#include "core/cloudstream_addon.h"
#include "core/net.h"
#include "core/json.h"
#include "core/stremio.h"
#include <SDL2/SDL.h>
#include <stdio.h>
#include <string.h>

#ifdef SB_ANDROIDTV
extern int atv_cloudstream_port(void);
extern int atv_cloudstream_take_dirty(void);
extern void atv_cloudstream_set_auth_key(const char *key);
extern void app_refresh_boards(void);
extern void sb_addons_invalidate(void);

#define MAX_VIRT 64
static int started, pending, pendingProv, lastPort;
static Uint32 lastPollMs;
static char curUrl[128], lastAuth[512];
static cJSON *man, *manProv;
static cJSON *merged;
static const cJSON *deviceAddon;
static const cJSON *providerAddons[MAX_VIRT];
static int providerAddonN;
static const cJSON *srcSeen;
static int srcN, manVer, manProvVer, mergedVer;

static int is_cs_addon(const cJSON *ad) {
  return !strcmp(js_str(js_obj(ad, "manifest"), "id", ""), "local.origin.cloudstream");
}

static void on_man(int st, const unsigned char *b, size_t n, void *ud) {
  (void)ud; (void)n;
  pending = 0;
  cJSON *j = st == 200 ? net_json(b) : NULL;
  if (!cJSON_IsObject(j) || !js_arr(j, "resources") ||
      strcmp(js_str(j, "id", ""), "local.origin.cloudstream")) {
    fprintf(stderr, "[cloudstream] manifest fetch failed: status=%d len=%zu\n", st, n);
    net_json_free(j);
    return;
  }
  cJSON *old = man; man = j; manVer++; cJSON_Delete(old);
  fprintf(stderr, "[cloudstream] manifest updated (port=%d, ver=%d)\n", lastPort, manVer);
  sb_addons_invalidate(); app_refresh_boards();
}

static void on_man_providers(int st, const unsigned char *b, size_t n, void *ud) {
  (void)ud; (void)n;
  pendingProv = 0;
  cJSON *j = st == 200 ? net_json(b) : NULL;
  if (!cJSON_IsObject(j) || !cJSON_IsArray(js_arr(j, "providers"))) {
    fprintf(stderr, "[cloudstream] provider list failed: status=%d len=%zu\n", st, n);
    net_json_free(j);
    return;
  }
  cJSON *old = manProv; manProv = j; manProvVer++; cJSON_Delete(old);
  fprintf(stderr, "[cloudstream] %d provider addon(s) ready (ver=%d)\n",
    cJSON_GetArraySize(js_arr(manProv, "providers")), manProvVer);
  sb_addons_invalidate(); app_refresh_boards();
}

static void fetch_manifest(int port) {
  if (port <= 0) return;
  snprintf(curUrl, sizeof curUrl, "http://127.0.0.1:%d/manifest.json", port);
  if (!pending) pending = net_get(curUrl, on_man, NULL) != 0;
  char purl[160]; snprintf(purl, sizeof purl, "http://127.0.0.1:%d/cs/providers/manifest.json", port);
  if (!pendingProv) pendingProv = net_get(purl, on_man_providers, NULL) != 0;
}

void cloudstream_addon_start(void) {
  started = 1;
  lastPort = atv_cloudstream_port();
  lastPollMs = SDL_GetTicks();
  const char *ak = sb_auth_key();
  snprintf(lastAuth, sizeof lastAuth, "%s", ak ? ak : "");
  if (lastAuth[0]) atv_cloudstream_set_auth_key(lastAuth);
  fetch_manifest(lastPort);
}

void cloudstream_addon_tick(void) {
  if (!started) return;
  Uint32 now = SDL_GetTicks();
  if (now - lastPollMs < 1000) return;
  lastPollMs = now;
  const char *ak = sb_auth_key();
  const char *curAk = ak ? ak : "";
  if (strcmp(curAk, lastAuth)) {
    snprintf(lastAuth, sizeof lastAuth, "%s", curAk);
    atv_cloudstream_set_auth_key(curAk);
  }
  int p = atv_cloudstream_port();
  int dirty = atv_cloudstream_take_dirty();
  if (p > 0 && (p != lastPort || dirty || !man || !manProv)) {
    lastPort = p;
    fetch_manifest(p);
  }
}

cJSON *cloudstream_addons_merge(cJSON *accountAddons) {
  int provN = manProv ? cJSON_GetArraySize(js_arr(manProv, "providers")) : 0;
  if (!man && !provN) return accountAddons;
  const cJSON *ad;
  if (accountAddons) cJSON_ArrayForEach(ad, accountAddons)
    if (is_cs_addon(ad)) return accountAddons;
  int n = cJSON_IsArray(accountAddons) ? cJSON_GetArraySize(accountAddons) : 0;
  int ver = manVer + manProvVer + lastPort;
  if (merged && srcSeen == accountAddons && srcN == n && mergedVer == ver) return merged;

  cJSON_Delete(merged);
  merged = cJSON_IsArray(accountAddons) ? cJSON_Duplicate(accountAddons, 1) : cJSON_CreateArray();
  deviceAddon = NULL; providerAddonN = 0;
  if (man) {
    cJSON *entry = cJSON_CreateObject();
    cJSON_AddStringToObject(entry, "transportUrl", curUrl);
    cJSON_AddItemToObject(entry, "manifest", cJSON_Duplicate(man, 1));
    cJSON_AddItemToArray(merged, entry);
    deviceAddon = entry;
  }
  if (manProv) {
    const cJSON *ps = js_arr(manProv, "providers"), *p;
    cJSON_ArrayForEach(p, ps) {
      if (providerAddonN >= MAX_VIRT) break;
      const char *key = js_str(p, "key", NULL);
      const cJSON *pm = js_obj(p, "manifest");
      if (!key || !*key || !pm) continue;
      char url[256];
      snprintf(url, sizeof url, "http://127.0.0.1:%d/cs/p/%s/manifest.json", lastPort, key);
      cJSON *entry = cJSON_CreateObject();
      cJSON_AddStringToObject(entry, "transportUrl", url);
      cJSON_AddItemToObject(entry, "manifest", cJSON_Duplicate(pm, 1));
      cJSON_AddItemToArray(merged, entry);
      providerAddons[providerAddonN++] = entry;
    }
  }
  srcSeen = accountAddons; srcN = n; mergedVer = ver;
  return merged;
}

int cloudstream_addon_is_local(const cJSON *addon) {
  if (!addon) return 0;
  if (addon == deviceAddon || is_cs_addon(addon)) return 1;
  for (int i = 0; i < providerAddonN; i++) if (addon == providerAddons[i]) return 1;
  return strstr(js_str(js_obj(addon, "transportUrl"), ""), "/cs/p/") != NULL ? 1 : 0;
}
#else
void cloudstream_addon_start(void) {}
void cloudstream_addon_tick(void) {}
cJSON *cloudstream_addons_merge(cJSON *accountAddons) { return accountAddons; }
int cloudstream_addon_is_local(const cJSON *addon) { (void)addon; return 0; }
#endif
