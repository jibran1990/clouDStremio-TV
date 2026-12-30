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

static int started, pending, lastPort;
static Uint32 lastPollMs;
static char curUrl[128];
static char lastAuth[512];
static cJSON *man;
static cJSON *merged;
static const cJSON *deviceAddon;
static const cJSON *srcSeen;
static int srcN, manVer, mergedVer;

static int is_cs_addon(const cJSON *ad) {
  return !strcmp(js_str(js_obj(ad, "manifest"), "id", ""), "local.origin.cloudstream");
}

static void on_man(int st, const unsigned char *b, size_t n, void *ud) {
  (void)ud;
  (void)n;
  pending = 0;
  cJSON *j = st == 200 ? net_json(b) : NULL;
  if (!cJSON_IsObject(j) || !js_arr(j, "resources") ||
      strcmp(js_str(j, "id", ""), "local.origin.cloudstream")) {
    fprintf(stderr, "[cloudstream] manifest fetch failed: status=%d len=%zu\n", st, n);
    net_json_free(j);
    return;
  }
  cJSON *old = man;
  man = j;
  manVer++;
  cJSON_Delete(old);
  fprintf(stderr, "[cloudstream] manifest updated (port=%d, ver=%d)\n", lastPort, manVer);
  sb_addons_invalidate();
  app_refresh_boards();
}

static void fetch_manifest(int port) {
  if (port <= 0 || pending)
    return;
  snprintf(curUrl, sizeof curUrl, "http://127.0.0.1:%d/manifest.json", port);
  pending = net_get(curUrl, on_man, NULL) != 0;
}

void cloudstream_addon_start(void) {
  started = 1;
  lastPort = atv_cloudstream_port();
  lastPollMs = SDL_GetTicks();
  if (lastPort > 0)
    fetch_manifest(lastPort);
}

void cloudstream_addon_tick(void) {
  if (!started)
    return;
  Uint32 now = SDL_GetTicks();
  if (now - lastPollMs < 1000)
    return;
  lastPollMs = now;

  const char *ak = sb_auth_key();
  const char *curAk = ak ? ak : "";
  if (strcmp(curAk, lastAuth)) {
    snprintf(lastAuth, sizeof lastAuth, "%s", curAk);
    atv_cloudstream_set_auth_key(curAk);
  }

  int p = atv_cloudstream_port();
  int dirty = atv_cloudstream_take_dirty();
  if (p > 0 && (p != lastPort || dirty || !man)) {
    lastPort = p;
    fetch_manifest(p);
  }
}

cJSON *cloudstream_addons_merge(cJSON *accountAddons) {
  if (!man || lastPort <= 0)
    return accountAddons;
  int n = cJSON_IsArray(accountAddons) ? cJSON_GetArraySize(accountAddons) : 0;
  if (merged && srcSeen == accountAddons && srcN == n && mergedVer == manVer)
    return merged;

  cJSON *next = cJSON_CreateArray();
  if (cJSON_IsArray(accountAddons)) {
    const cJSON *ad;
    cJSON_ArrayForEach(ad, accountAddons) {
      if (!is_cs_addon(ad))
        cJSON_AddItemToArray(next, cJSON_Duplicate(ad, 1));
    }
  }
  cJSON *entry = cJSON_CreateObject();
  char url[128];
  snprintf(url, sizeof url, "http://127.0.0.1:%d/manifest.json", lastPort);
  cJSON_AddStringToObject(entry, "transportUrl", url);
  cJSON_AddStringToObject(entry, "transportName", "http");
  cJSON_AddItemToObject(entry, "manifest", cJSON_Duplicate(man, 1));
  cJSON_AddItemToArray(next, entry);

  cJSON_Delete(merged);
  merged = next;
  deviceAddon = entry;
  srcSeen = accountAddons;
  srcN = n;
  mergedVer = manVer;
  return merged;
}

int cloudstream_addon_is_local(const cJSON *addon) {
  return addon && (addon == deviceAddon || is_cs_addon(addon));
}
#else
void cloudstream_addon_start(void) {}
void cloudstream_addon_tick(void) {}
cJSON *cloudstream_addons_merge(cJSON *accountAddons) { return accountAddons; }
int cloudstream_addon_is_local(const cJSON *addon) { (void)addon; return 0; }
#endif
